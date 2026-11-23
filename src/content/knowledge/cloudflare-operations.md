---
title: "Cloudflare for operations: proxying, SSL modes, caching, 52x errors, real client IPs, and locking down the origin"
summary: What changes when a DNS record is proxied, which SSL/TLS mode to use and why Flexible causes redirect loops, how Cloudflare decides what to cache, what each 52x error means and where to look, getting the visitor's real IP at the origin, and keeping attackers from bypassing Cloudflare with firewall rules, authenticated origin pulls or a Tunnel.
category: networking
tags: [Cloudflare, CDN, DNS, TLS, Troubleshooting]
created: 2026-11-22
---

For anyone running a site or API behind Cloudflare's proxy; it assumes basic DNS and TLS ([DNS debugging](/knowledge/dns-debugging-cloudflare/), [TLS certificates](/knowledge/tls-certificates-secrets/)). Limits and behaviors were re-checked against Cloudflare's documentation on 2026-11-23; the response headers come from this site, which runs behind Cloudflare, and the Tunnel configuration was validated with `cloudflared` 2026.11.1. Deploying to Pages is in [Cloudflare Pages with GitHub Actions](/knowledge/cloudflare-pages-github-actions/).

## What "proxied" changes

A DNS record with the orange cloud (**proxied**) behaves very differently from one with the grey cloud (**DNS only**): DNS answers return **Cloudflare's IP addresses**, and every request goes through two separate connections.

```plaintext
 visitor
   │ connection 1: TLS with Cloudflare's edge certificate
   ▼
┌───────────────────────────────┐  cache, WAF, rate limits,
│ Cloudflare edge (nearest PoP) │  Access; adds cf-ray
└───────────────┬───────────────┘
                │ connection 2: set by the SSL/TLS mode
                │ (Flexible = plain HTTP); errors here = 52x
                ▼
┌───────────────────────────────┐  sees Cloudflare's IPs;
│ origin: nginx, app, Tunnel    │  visitor IP arrives in
└───────────────────────────────┘  CF-Connecting-IP
```

- A **PoP** (point of presence) is one Cloudflare data center; visitors reach the nearest.
- Only HTTP and HTTPS on specific ports are proxied: 80, 8080, 8880, 2052, 2082, 2086, 2095 for HTTP and 443, 2053, 2083, 2087, 2096, 8443 for HTTPS. Caching works only on 80, 443 and 8080 by default. **SSH, databases, mail (MX targets) and other protocols must be DNS only**, or they simply don't connect.
- The origin's IP is hidden only as long as nothing else reveals it: a grey-cloud record on the same server, old DNS history, or the server sending email directly.
- Every response carries a `cf-ray` header (a request ID ending in the data center code) and `server: cloudflare`. Quote the ray ID when asking Cloudflare support about a request.

```text
$ curl -sI https://thaihuyhoang.me/ | grep -iE '^(server|cf-ray|cf-cache-status):'
server: cloudflare
cf-cache-status: DYNAMIC
cf-ray: a5ef15746a3ba8d5-SIN
```

## SSL/TLS encryption modes

The encryption mode decides connection 2. Zones are being moved gradually to **Automatic SSL/TLS**, the default, which picks the most secure mode the origin supports and never lowers an existing setting. The custom modes:

| Mode | Cloudflare → origin | Use it? |
|---|---|---|
| Off | Plain HTTP, and visitors get HTTP too | No |
| Flexible | Plain HTTP to the origin, while visitors see HTTPS | Avoid: traffic to the origin is unencrypted |
| Full | HTTPS to the origin when the visitor used HTTPS, **without validating** the certificate (self-signed, expired, wrong name all accepted) | Only as a short step towards Full (strict) |
| **Full (strict)** | Like Full, but the certificate must be valid (public CA or Cloudflare Origin CA) and match the host name | **Yes** |
| Strict (SSL-Only Origin Pull) | Always HTTPS to the origin with validation, even for HTTP visitors | When the origin must never see plain HTTP |

- **The classic redirect loop**: in Flexible mode Cloudflare talks HTTP to the origin; the origin redirects HTTP to HTTPS; Cloudflare follows with HTTP again; browsers end with `ERR_TOO_MANY_REDIRECTS`. Full (strict) with a certificate on the origin fixes it.
- For the origin certificate in Full (strict), use a public certificate (Let's Encrypt) or a **Cloudflare Origin CA** certificate. Origin CA certificates are trusted only by Cloudflare, not by browsers, so they're fine behind the proxy and useless if you ever turn it off.
- Turn on **Always Use HTTPS** at the edge instead of redirecting on the origin (this site: `http://` answers `301` to `https://`), and set HSTS in one place only.

## Caching

- By default Cloudflare caches by **file extension** (images, CSS, JS, fonts, archives…) and **does not cache HTML or JSON**. It respects the origin's `Cache-Control`: `private`, `no-store` and a `Set-Cookie` header prevent caching; `no-cache` and `max-age=0` make Cloudflare store the response but revalidate it with the origin each time.
- The `cf-cache-status` response header tells you what happened:

| Value | Meaning |
|---|---|
| `HIT` | Served from Cloudflare's cache |
| `MISS` | Eligible, but not in cache; fetched from the origin |
| `EXPIRED` | In cache but expired; fetched from the origin again |
| `REVALIDATED` | In cache and stale, but the origin confirmed it's unchanged |
| `UPDATING` | Expired, served from cache while the origin refreshes it in the background |
| `STALE` | Expired, served from cache because the origin couldn't be reached |
| `BYPASS` | Eligible at request time, but the origin's response wasn't cacheable (headers or a rule) |
| `DYNAMIC` | Not eligible by default (HTML, API responses); no cache lookup at all |
| `NONE` / `UNKNOWN` | Cloudflare generated the response itself (a Worker, a WAF block, a redirect) |

On this site, pages return `DYNAMIC` (`cache-control: public, max-age=0, must-revalidate`), while the fingerprinted assets return `HIT` with `cache-control: public, max-age=31536000, immutable`. That's the pattern to aim for: **put a content hash in asset file names** and cache them for a year; nothing ever needs purging.

- To cache HTML or API responses, or to bypass caching for a path, use **Cache Rules**. Purge by URL after a deploy if HTML is cached; "Purge everything" sends a burst of traffic to the origin.
- **Page Rules are deprecated.** Use Cache Rules, Configuration Rules, Redirect Rules and Origin Rules for anything new.

## Errors: what they mean and where to look

| Error or symptom | Meaning | Usual causes |
|---|---|---|
| 520 | The origin returned an unknown or empty response | The app crashed mid-response, reset the connection, or sent headers that are too large |
| 521 | The origin refused the connection | The web server is down, or a firewall rejects Cloudflare's IP ranges |
| 522 | Connecting to the origin timed out | A security group or firewall silently drops Cloudflare's IPs, the origin is overloaded, or the record points at the wrong IP |
| 523 | The origin is unreachable | Wrong IP address, or the origin's network or routing is down |
| 524 | Connected, but no HTTP response within the Proxy Read Timeout (125 seconds) | A slow request: an export, a report, a long query |
| 525 | TLS handshake with the origin failed (Full or Full (strict)) | Nothing listening with TLS on 443, an SNI mismatch, no shared TLS version or cipher |
| 526 | The origin's certificate is invalid (Full (strict)) | Expired, self-signed, or issued for another name |
| 530 | Shown together with a 1xxx error | With Cloudflare Tunnel, usually the tunnel isn't connected |
| `ERR_TOO_MANY_REDIRECTS` | Redirect loop | Flexible mode plus an HTTP-to-HTTPS redirect on the origin |
| Error 1000 | A proxied record points at a Cloudflare IP | [DNS debugging](/knowledge/dns-debugging-cloudflare/) |
| `413` on large uploads | Request body over the plan's limit: 100 MB on Free and Pro, 200 MB on Business | Upload directly to storage (presigned S3/R2 URLs) |

How to narrow a 52x down:

1. **Ask the origin directly, bypassing Cloudflare**, from a machine allowed to reach it: `curl -sv --resolve app.example.com:443:<origin-ip> https://app.example.com/health`. If this fails too, the problem is the origin, not Cloudflare.
2. **Check the origin's logs** for requests from Cloudflare's IPs at that time. No log line at all points to the network (521, 522, 523); an error in the log points to the application (520, 524).
3. **For 524**, long-running work shouldn't be a single HTTP request: start a background job and poll for its result. Only Enterprise can raise the timeout (up to 6,000 seconds).
4. **For 525/526**, test the origin's certificate as Cloudflare sees it: `openssl s_client -connect <origin-ip>:443 -servername app.example.com` ([reading the output](/knowledge/tls-certificates-secrets/#the-commands-youll-use)).

WebSockets are proxied, and HTTP/3 is available at the edge whatever the origin supports.

## The visitor's real IP at the origin

Behind the proxy, every request reaches the origin from a Cloudflare address. The visitor's IP arrives in the **`CF-Connecting-IP`** header (and is appended to `X-Forwarded-For`). In nginx, restore it with the real IP module, trusting the header only from Cloudflare's ranges:

```nginx
# Cloudflare's ranges: https://www.cloudflare.com/ips-v4 and /ips-v6 (keep the list in sync)
set_real_ip_from 173.245.48.0/20;
set_real_ip_from 103.21.244.0/22;
# ... every range from both lists
real_ip_header CF-Connecting-IP;
```

Generate this file from the two URLs in your configuration management, since the list changes occasionally. Why trusting the header from anyone else lets clients spoof their IP, with a test: [Nginx as a reverse proxy](/knowledge/nginx-reverse-proxy/#a-complete-reverse-proxy-configuration).

## Keeping people from going around Cloudflare

If the origin accepts traffic from anywhere, an attacker who finds its IP skips the WAF, rate limits and DDoS protection. Three ways to close that, from simplest to strongest:

- **Firewall to Cloudflare's IPs**: allow 80/443 on the origin's security group or firewall only from Cloudflare's published ranges.
- **Authenticated Origin Pulls**: Cloudflare presents a client certificate to the origin (mTLS), and the origin rejects connections without it. The global certificate is shared by all Cloudflare accounts, so it only proves the request came through Cloudflare; to prove it came from **your** account, upload your own certificate (zone-level or per-hostname). It doesn't apply in Off or Flexible mode, and doesn't work with Tunnel.
- **Cloudflare Tunnel**: `cloudflared` runs next to the app and opens **outbound-only** connections to Cloudflare. The origin needs no public IP and no open inbound port.

```yaml
# /etc/cloudflared/config.yml
tunnel: 6ff42ae2-765d-4adf-8112-31c55c1551ef
credentials-file: /etc/cloudflared/6ff42ae2-765d-4adf-8112-31c55c1551ef.json

ingress:
  - hostname: app.example.com
    service: http://localhost:8000
  - hostname: grafana.example.com
    service: http://localhost:3000
  - service: http_status:404 # required catch-all as the last rule
```

```text
$ cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
OK
$ cloudflared tunnel --config /etc/cloudflared/config.yml ingress rule https://grafana.example.com/d/abc
Matched rule #1
	hostname: grafana.example.com
	service: http://localhost:3000
```

Without the final catch-all, validation fails with `The last ingress rule must match all URLs (i.e. it should not have a hostname or path filter)`. Tunnels can also be created and configured entirely from the dashboard, in which case `cloudflared` only needs the token.

**Internal tools** (Grafana, admin panels, staging) don't belong on the open internet even behind Cloudflare. Put them behind **Cloudflare Access** (Zero Trust): visitors log in with your identity provider before any request reaches the app.

## Security settings worth knowing

- **WAF managed rules** block common attacks (SQL injection, known CVEs); start in log mode for an API, then block.
- **Rate limiting rules** protect login and expensive endpoints at the edge, before traffic reaches the origin.
- **Under Attack Mode** puts a challenge in front of every visitor during an attack; it breaks API clients, so scope it with rules where possible.
- Restrict API tokens to the zones and permissions a tool needs, and manage zones, records and rules with the Cloudflare Terraform provider, so changes are reviewed like code ([Terraform](/knowledge/terraform-essentials/)).

## Going further

- **Workers** for logic at the edge (redirects, header rewrites, A/B tests), and **R2** for S3-compatible storage without egress fees.
- **Load Balancing** with health checks across origins or regions.
- **Logpush** to ship request logs (with ray IDs, cache status and origin timings) to S3 or a log platform.
- **Spectrum** to proxy non-HTTP protocols (SSH, game servers, MQTT) on paid plans.
