---
title: "Nginx as a reverse proxy: proxy_pass rules, headers, timeouts, TLS, rate limits, and debugging 502 and 504"
summary: How nginx picks a location, the proxy_pass trailing-slash rules that silently rewrite URLs, a complete reverse proxy config with TLS, real client IPs, WebSockets, rate limiting and upstream re-resolution, the add_header trap, and what 502, 504, 413 and 429 mean with the exact log lines.
category: networking
tags: [Nginx, Reverse proxy, TLS, HTTP, Troubleshooting]
created: 2026-11-22
---

For anyone who puts nginx in front of an application; it assumes HTTP basics and [NAT and load balancers](/knowledge/networking-fundamentals/#nat). Every behavior described here was tested on nginx 1.30 in Docker, in front of a small backend that echoes the path and headers it receives, and re-checked on nginx 1.30.7 on 2026-11-23. The log lines are copied from those runs. Certificates are covered in [TLS and secrets](/knowledge/tls-certificates-secrets/). This note is the reference for real client IPs behind proxies (`X-Forwarded-For`, `real_ip`) and for HTTP status codes behind a proxy.

## How nginx picks a location

For each request, nginx chooses one `location` block:

1. An exact match `location = /path` wins immediately.
2. Otherwise nginx finds the **longest matching prefix**. If that prefix is marked `^~`, it wins and regexes are skipped.
3. Otherwise the **regex locations** (`~` case-sensitive, `~*` case-insensitive) are tried in the order they appear in the file; the first match wins.
4. If no regex matches, the longest prefix from step 2 is used.

```nginx
location = /          { return 200 "exact =\n"; }
location /static/     { return 200 "prefix /static/\n"; }
location ^~ /assets/  { return 200 "prefix ^~ /assets/\n"; }
location ~* \.(png|jpg)$ { return 200 "regex image\n"; }
location /            { return 200 "prefix / (fallback)\n"; }
```

```text
/                  -> exact =
/index.html        -> prefix / (fallback)
/static/app.js     -> prefix /static/
/static/logo.png   -> regex image          (the regex beats the longer prefix)
/assets/logo.png   -> prefix ^~ /assets/   (^~ stops the regex search)
/photos/cat.jpg    -> regex image
```

The `/static/logo.png` case surprises people: a regex location further down the file takes over a prefix that looks more specific. Use `^~` on prefixes that must win.

## proxy_pass: the trailing slash changes the URL

Whether `proxy_pass` has a URI part (anything after the host and port, even just `/`) decides what the backend receives. Requesting `/api/users?id=7`:

| Config | Backend receives |
|---|---|
| `location /api/ { proxy_pass http://app; }` | `/api/users?id=7`: the URI is passed unchanged |
| `location /api/ { proxy_pass http://app/; }` | `/users?id=7`: the matched prefix `/api/` is replaced by `/` |
| `location /api { proxy_pass http://app/; }` | `//users?id=7` (the prefix `/api` is replaced by `/`, leaving a double slash), **and `/apiv2/x` becomes `/v2/x`** |

- No URI in `proxy_pass` means "forward the path as is". A URI means "replace the matched location prefix with this".
- Keep the location and the `proxy_pass` URI symmetrical (both end in `/`, or neither has a URI). The last row shows why: `location /api` also matches `/apiv2/…`, and the rewrite then produces paths nobody intended.
- With a regex location or a variable in `proxy_pass`, nginx can't do the prefix replacement; rewrite explicitly in those cases.

## A complete reverse proxy configuration

```nginx
resolver 127.0.0.11 valid=10s; # Docker's DNS here; in a VPC, the VPC resolver (base of the CIDR + 2)

upstream app {
    zone app 64k;
    server backend:8000 resolve; # re-resolve when the backend's IP changes (nginx 1.27.3+)
    keepalive 32;
}

map $http_upgrade $connection_upgrade {
    default upgrade;
    ""      "";
}

limit_req_zone $binary_remote_addr zone=per_ip:10m rate=10r/s;

log_format timed '$remote_addr "$request" $status $body_bytes_sent '
                 'rt=$request_time uct=$upstream_connect_time urt=$upstream_response_time us=$upstream_status';

server {
    listen 80;
    server_name app.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    http2 on;
    server_name app.example.com;

    ssl_certificate     /etc/nginx/tls/fullchain.pem;
    ssl_certificate_key /etc/nginx/tls/app.key;
    ssl_protocols       TLSv1.2 TLSv1.3;
    add_header Strict-Transport-Security "max-age=31536000" always;

    access_log /var/log/nginx/access.log timed;
    client_max_body_size 10m;

    # Behind a load balancer: trust X-Forwarded-For only from these addresses
    set_real_ip_from 172.16.0.0/12;
    real_ip_header   X-Forwarded-For;
    real_ip_recursive on;

    location /api/ {
        limit_req zone=per_ip burst=20 nodelay;
        limit_req_status 429;

        proxy_pass http://app;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade           $http_upgrade;
        proxy_set_header Connection        $connection_upgrade;

        proxy_connect_timeout 5s;
        proxy_read_timeout    60s;
    }

    location / {
        root      /usr/share/nginx/html;
        try_files $uri $uri/ /index.html; # single-page app: unknown paths get index.html
    }
}
```

What each part does, and what the tests showed:

- **`upstream` with `keepalive`** reuses connections to the backend instead of opening one per request. It needs `proxy_http_version 1.1` and a `Connection` header that isn't `close`; the `map` sends an empty `Connection` header for normal requests (keeping keep-alive) and `upgrade` for WebSockets.
- **`resolve` in the upstream** makes nginx look the name up again as it changes. Without it, nginx resolves a hostname **once, at startup**. In the test, the backend container was recreated with a new IP: the server using `resolve` was back to 200 within the resolver's 10-second `valid` time, while a `proxy_pass http://backend:8000` server kept sending traffic to the old IP (`connect() failed (111: Connection refused)` → 502) until nginx was reloaded. This matters for containers, Kubernetes services addressed by name, and AWS load balancers, whose IPs change.
- **The forwarded headers** tell the backend the original host, client IP and scheme (`X-Forwarded-Proto: https`), which it needs for redirects and absolute URLs. The backend received `host: app.example.com`, `xfp: https`, and the client IP in `X-Real-IP` and `X-Forwarded-For`.
- **`real_ip`** replaces `$remote_addr` with the client IP from `X-Forwarded-For`, but only when the request comes from an address in `set_real_ip_from` (your load balancer's range). Without that restriction, any client can claim any IP. One side effect seen in the test: because `$remote_addr` is now the client, `$proxy_add_x_forwarded_for` appends the client IP a second time (`203.0.113.9, 203.0.113.9`). Have the backend use `X-Real-IP`, or the first entry of `X-Forwarded-For`.
- **`http2 on`** is its own directive since nginx 1.25.1; the old `listen 443 ssl http2` form is deprecated.
- **The HTTP server only redirects** to HTTPS, keeping the path and query string: `301 https://app.example.com/api/x`.
- **`try_files … /index.html`** returns the app's `index.html` for client-side routes such as `/settings/profile`, while real files are served normally.

How the client IP travels through a load balancer and nginx. In a test with a second container as the client, a forged `X-Forwarded-For: 1.2.3.4` arrived as `1.2.3.4, <client IP>` and nginx still set `$remote_addr` to the real client:

```plaintext
 client 203.0.113.9   (may forge X-Forwarded-For: 1.2.3.4)
      │
      ▼
 load balancer 172.18.0.5
      │   appends the address it saw:
      │   X-Forwarded-For: 1.2.3.4, 203.0.113.9
      ▼
 nginx: the request comes from 172.18.0.5, which is in
      │   set_real_ip_from, so the header is trusted;
      │   real_ip_recursive takes the last untrusted entry
      ▼
 $remote_addr = 203.0.113.9   (the forged 1.2.3.4 is ignored)
```

## The add_header trap

`add_header` directives are inherited from the enclosing level **only if the current level has none of its own**. One `add_header` in a location silently drops every header set at the server level there, including HSTS and security headers:

```nginx
server {
    add_header X-Server-Level "yes" always;
    location /plain/ { proxy_pass http://app/; }
    location /extra/ { proxy_pass http://app/; add_header X-Location-Level "yes" always; }
}
```

```text
/plain/  ->  X-Server-Level: yes
/extra/  ->  X-Location-Level: yes        (X-Server-Level is gone)
```

Either repeat the server-level headers in the location (an `include` file helps), or, on nginx 1.29.3 and newer, add `add_header_inherit merge;`, which keeps the inherited headers and adds the new ones. Also note the `always` parameter: without it, `add_header` only applies to 2xx and 3xx responses, so error pages lose your security headers.

## Timeouts, sizes and buffering

| Directive | Default | What it controls |
|---|---|---|
| `proxy_connect_timeout` | 60s | Establishing the TCP connection to the backend. Keep it short (a few seconds) so a dead backend fails fast |
| `proxy_read_timeout` | 60s | Time between two reads from the backend, not the total request time. Exceeding it gives a 504 |
| `proxy_send_timeout` | 60s | Time between two writes to the backend |
| `client_max_body_size` | 1m | Largest request body; above it the client gets 413 |
| `keepalive_timeout` | 75s | How long idle client connections stay open |
| `proxy_buffering` | on | nginx reads the backend's response into buffers before sending it on. Turn off for streaming (Server-Sent Events, long polling) |

- When nginx sits behind an AWS ALB, the backend's keep-alive timeout should be longer than the load balancer's idle timeout (60 seconds by default), or the load balancer reuses a connection nginx just closed, and you get occasional 502s from the ALB.
- Raise `proxy_read_timeout` only for the locations that need it (reports, exports), not globally.
- File uploads usually need a larger `client_max_body_size` in exactly one location.

## Rate limiting

```nginx
limit_req_zone $binary_remote_addr zone=per_ip:10m rate=10r/s;   # in http {}
limit_req zone=per_ip burst=20 nodelay;                         # in a location
limit_req_status 429;
```

- `rate` is the steady rate per key, `burst` the number of extra requests allowed in a spike, and `nodelay` serves the burst immediately instead of spacing it out.
- **The default status for rejected requests is 503**, which looks like an outage on dashboards and makes clients retry. Set `limit_req_status 429`.
- In the test, 40 quick requests produced 35 × 200 and 5 × 429, with this in the error log: `limiting requests, excess: 20.300 by zone "per_ip", client: 172.18.0.1`.
- Behind a load balancer, `$binary_remote_addr` is only the client's IP if `real_ip` is configured; otherwise every client shares the load balancer's address and one busy user throttles everyone.

## When it breaks: status codes and their log lines

Start with who produced the code. These usually come from the application or the load balancer, not from nginx's own error log:

| Code | Usually means |
|---|---|
| 301, 302, 307, 308 | Redirects. A redirect loop usually means TLS ends at the load balancer while the app ignores `X-Forwarded-Proto` and keeps redirecting to HTTPS |
| 401 / 403 | Not authenticated / authenticated but not allowed, or blocked by a WAF or IP rule |
| 404 | A wrong path, the wrong virtual host (`server_name`), or a `proxy_pass` URI that rewrote the path (above) |
| 500 | The application failed: read its logs |
| 503 | No healthy upstream, overload, maintenance, or nginx's rate limit without `limit_req_status` |

For the codes nginx produces, the access log tells you what happened and the error log tells you why. With the `timed` log format above, every line shows the total time (`rt`), the upstream connect and response times (`uct`, `urt`) and the upstream status (`us`):

```text
203.0.113.9 "GET /api/orders HTTP/2.0" 200 123 rt=0.001 uct=0.000 urt=0.001 us=200
```

| Status | Error log | Meaning |
|---|---|---|
| 502 | `connect() failed (111: Connection refused) while connecting to upstream` | Nothing is listening at the backend address: the app is down, the wrong port, or a stale IP (see `resolve`) |
| 502 | `upstream prematurely closed connection while reading response header from upstream` | The backend closed the connection mid-request: it crashed, or its keep-alive timeout is shorter than nginx's reuse |
| 502 | `no live upstreams while connecting to upstream` | Every server in the upstream group has been marked failed |
| 504 | `upstream timed out (110: Connection timed out) while reading response header from upstream` | The backend accepted the request but didn't answer within `proxy_read_timeout`. In the test, a 4-second request against a 2-second timeout returned 504 after exactly 2.0 seconds |
| 413 | (client error, logged as `client intended to send too large body`) | Body larger than `client_max_body_size` |
| 429 / 503 | `limiting requests, excess: … by zone …` | Rate limit hit (503 unless `limit_req_status` is set) |
| 499 | (access log only) | The client gave up before nginx answered, typically a client timeout shorter than the backend's work |

When `urt` is large and `uct` small, the backend is slow; when `uct` is large, connecting is the problem (network, a full accept queue, a firewall). When there's no upstream time at all, nginx answered by itself (a redirect, a static file, a rate limit).

## Working with the configuration safely

```bash
nginx -t                   # check syntax and that files, certificates and keys load
nginx -T                   # print the complete configuration nginx would use, with all includes
nginx -s reload            # or systemctl reload nginx: new workers take over, no dropped connections
```

- Always `nginx -t` before reloading. A certificate and key that don't belong together fail here with `key values mismatch`, instead of at the next restart.
- `nginx -T` answers "which file sets this?" when configuration is spread across `conf.d/` and `sites-enabled/`.
- In the official Docker image, `/var/log/nginx/access.log` and `error.log` are symlinks to the container's stdout and stderr: read them with `docker logs`, not `tail`.

## Going further

- **Caching**: `proxy_cache` with `proxy_cache_valid` and `proxy_cache_use_stale` to keep serving when the backend is down.
- **Load balancing methods**: `least_conn`, `ip_hash`/`hash` for stickiness, `max_fails` and `fail_timeout` for passive health checks (active health checks need NGINX Plus or another proxy).
- **Security headers and TLS details**: the Mozilla SSL Configuration Generator, `Content-Security-Policy`, OCSP and session resumption settings.
- **Alternatives**: HAProxy for advanced load balancing, Caddy for automatic HTTPS with almost no configuration, Envoy for service meshes and Gateway API. On Kubernetes, note that the community Ingress-NGINX controller was retired in March 2026 ([details](/knowledge/kubernetes-essentials/#a-complete-deployment)).
- **Observability**: the `stub_status` module with nginx-prometheus-exporter, and the timed access log shipped to Loki.
