---
title: "Cloudflare for operations: proxying, SSL modes, caching, 52x errors, real client IPs, and locking down the origin"
summary: What changes when a DNS record is proxied, which SSL/TLS mode to use and why Flexible causes redirect loops, how Cloudflare decides what to cache, what each 52x error means and where to look, getting the visitor's real IP at the origin, and keeping attackers from bypassing Cloudflare with firewall rules, authenticated origin pulls or a Tunnel.
category: networking
tags: [Cloudflare, CDN, DNS, TLS, Troubleshooting]
created: 2026-11-22
---

Limits and behaviors here were checked against Cloudflare's documentation in November 2026; the response headers come from this site, which runs behind Cloudflare, and the Tunnel configuration was validated with `cloudflared` 2026.11. For DNS delegation problems and error 1000, see [DNS debugging](/knowledge/dns-debugging-cloudflare/); for deploying to Pages, [Cloudflare Pages with GitHub Actions](/knowledge/cloudflare-pages-github-actions/).

## What "proxied" changes

A DNS record with the orange cloud (**proxied**) behaves very differently from one with the grey cloud (**DNS only**):

- DNS answers return **Cloudflare's IP addresses**, not your origin's. Visitors connect to the nearest Cloudflare data center, which opens a **separate connection** to your origin. TLS, caching, the WAF and rate limiting all happen in between.
- Only HTTP and HTTPS on specific ports are proxied: 80, 8080, 8880, 2052, 2082, 2086, 2095 for HTTP and 443, 2053, 2083, 2087, 2096, 8443 for HTTPS. **SSH, databases, mail (MX targets) and other protocols must be DNS only**, or they simply don't connect.
- The origin's IP is hidden only as long as nothing else reveals it: a grey-cloud record on the same server, old DNS history, or the server sending email directly.
- Every response carries a `cf-ray` header (a request ID, with the data center code at the end) and `server: cloudflare`. Quote the ray ID when asking Cloudflare support about a specific request.

```bash
curl -sI https://thaihuyhoang.me/ | grep -iE '^(server|cf-ray|cf-cache-status):'
# server: cloudflare
# cf-cache-status: DYNAMIC
# cf-ray: a5e8ee0acad10960-HKG
```

## SSL/TLS encryption modes

There are two TLS connections: visitor → Cloudflare and Cloudflare → origin. The encryption mode decides the second one.

| Mode | Cloudflare → origin | Use it? |
|---|---|---|
| Off | Plain HTTP, and visitors get HTTP too | No |
| Flexible | Plain HTTP to the origin, while visitors see HTTPS | Avoid: traffic to the origin is unencrypted |
| Full | HTTPS to the origin, any certificate accepted (even self-signed or expired) | Only as a short step towards Full (strict) |
| **Full (strict)** | HTTPS to the origin, certificate must be valid and match the host name | **Yes** |

- **The classic redirect loop**: in Flexible mode Cloudflare talks HTTP to the origin; the origin redirects HTTP to HTTPS; Cloudflare follows with HTTP again; browsers end with `ERR_TOO_MANY_REDIRECTS`. Switching to Full (strict) with a certificate on the origin fixes it.
- For the origin certificate in Full (strict), use a public certificate (Let's Encrypt) or a **Cloudflare Origin CA** certificate. Origin CA certificates are trusted only by Cloudflare, not by browsers, so they're fine behind the proxy and useless if you ever turn it off.
- Turn on **Always Use HTTPS** at the edge instead of redirecting on the origin, and set HSTS either at Cloudflare or on the origin, not twice with different values.

## Caching

- By default Cloudflare caches by **file extension** (images, CSS, JS, fonts, archives…), and **does not cache HTML or JSON**. It respects the origin's `Cache-Control`; `private`, `no-store`, `no-cache`, `max-age=0` and a `Set-Cookie` header all prevent caching.
- The `cf-cache-status` response header tells you what happened:

| Value | Meaning |
|---|---|
| `HIT` | Served from Cloudflare's cache |
| `MISS` | Not in cache; fetched from the origin (and probably cached now) |
| `EXPIRED` / `REVALIDATED` | Was in cache but stale; fetched again / confirmed unchanged |
| `STALE` / `UPDATING` | Served stale content while (or because) the origin couldn't be reached or is being refreshed |
| `BYPASS` | The origin or a rule said not to cache this response |
| `DYNAMIC` | Not eligible for caching by default (HTML, API responses) |

On this site, pages return `DYNAMIC` while the fingerprinted assets return `HIT` with `cache-control: public, max-age=31536000, immutable`. That's the pattern to aim for: **put a content hash in asset file names** and cache them for a year; nothing ever needs purging.
- To cache HTML or API responses, or to bypass caching for a path, use **Cache Rules**. Purge by URL after a deploy if HTML is cached; "Purge everything" sends a burst of traffic to the origin.
- **Page Rules are the legacy mechanism.** Cloudflare is migrating them to Cache Rules, Configuration Rules, Redirect Rules and Origin Rules; use those for anything new.

## 52x errors: what they mean and where to look

| Error | Meaning | Usual causes |
|---|---|---|
| 520 | The origin returned an unknown or empty response | The app crashed mid-response, reset the connection, or sent headers that are too large |
| 521 | The origin refused the connection | The web server is down, or a firewall rejects Cloudflare's IP ranges |
| 522 | Connecting to the origin timed out | A security group or firewall silently drops Cloudflare's IPs, the origin is overloaded, or the DNS record points at the wrong IP |
| 523 | The origin is unreachable | Wrong IP address, or the origin's network/routing is down |
| 524 | Connected, but no HTTP response within the proxy read timeout (125 seconds by default) | A slow request: an export, a report, a long query |
| 525 | TLS handshake with the origin failed (Full or Full (strict)) | Nothing listening with TLS on 443, an SNI mismatch, no shared TLS version or cipher |
| 526 | The origin's certificate is invalid (Full (strict)) | Expired, self-signed, or issued for another name |
| 530 | Shown together with a 1xxx error | With Cloudflare Tunnel, usually the tunnel isn't connected |

How to narrow it down:

1. **Ask the origin directly, bypassing Cloudflare**, from a machine that's allowed to reach it: `curl -sv --resolve app.example.com:443:<origin-ip> https://app.example.com/health`. If this fails too, the problem is the origin, not Cloudflare.
2. **Check the origin's logs** for requests from Cloudflare's IPs at that time. No log line at all points to the network (521, 522, 523); an error in the log points to the application (520, 524).
3. **For 524**, long-running work shouldn't be a single HTTP request: start a background job and poll for its result. (Enterprise plans can raise the timeout.)
4. **For 525/526**, test the origin's certificate as Cloudflare sees it: `openssl s_client -connect <origin-ip>:443 -servername app.example.com` ([reading the output](/knowledge/tls-certificates-secrets/#the-commands-youll-use)).

Other limits worth knowing: request bodies are limited to 100 MB on the Free and Pro plans (200 MB on Business), which breaks large uploads with a 413; WebSockets are proxied; HTTP/3 is available at the edge regardless of what the origin supports.

## The visitor's real IP at the origin

Behind the proxy, every request reaches the origin from a Cloudflare address. The visitor's IP arrives in the **`CF-Connecting-IP`** header (also appended to `X-Forwarded-For`). In nginx, restore it with the real IP module, trusting the header only from Cloudflare's ranges:

```nginx
# Cloudflare's ranges: https://www.cloudflare.com/ips-v4 and /ips-v6 (keep the list in sync)
set_real_ip_from 173.245.48.0/20;
set_real_ip_from 103.21.244.0/22;
set_real_ip_from 103.22.200.0/22;
# ... every range from both lists
real_ip_header CF-Connecting-IP;
```

The list changes occasionally, so generate this file from the two URLs in your configuration management rather than pasting it once. Without it, logs, rate limits and IP allowlists on the origin all see Cloudflare instead of the visitor ([nginx details](/knowledge/nginx-reverse-proxy/#a-complete-reverse-proxy-configuration)).

## Keeping people from going around Cloudflare

If the origin accepts traffic from anywhere, an attacker who finds its IP skips the WAF, rate limits and DDoS protection. Three ways to close that, from simplest to strongest:

- **Firewall to Cloudflare's IPs**: allow 80/443 on the origin's security group or firewall only from Cloudflare's published ranges.
- **Authenticated Origin Pulls**: Cloudflare presents a client certificate to the origin (mTLS), and the origin rejects connections without it. With Cloudflare's shared certificate, requests relayed through other Cloudflare accounts would still pass; upload your own certificate (per-hostname) to exclude those too.
- **Cloudflare Tunnel**: `cloudflared` runs next to the app and opens **outbound-only** connections to Cloudflare. The origin needs no public IP and no open inbound port at all.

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

```bash
cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
cloudflared tunnel --config /etc/cloudflared/config.yml ingress rule https://grafana.example.com/d/abc   # which rule matches?
```

Without the final catch-all, validation fails with `The last ingress rule must match all URLs`. Tunnels can also be created and configured entirely from the dashboard, in which case `cloudflared` only needs the token.

**Internal tools** (Grafana, admin panels, staging) don't belong on the open internet even behind Cloudflare. Put them behind **Cloudflare Access** (Zero Trust): visitors log in with your identity provider before any request reaches the app.

## Security settings worth knowing

- **WAF managed rules** block common attacks (SQL injection, known CVEs); start in log mode for an API, then block.
- **Rate limiting rules** protect login and expensive endpoints, at the edge before traffic reaches the origin.
- **Under Attack Mode** puts a challenge in front of every visitor during an attack; it breaks API clients, so scope it with rules where possible.
- Restrict API tokens to the zones and permissions a tool needs, and manage zones, records and rules with the Cloudflare Terraform provider, so changes are reviewed like code ([Terraform](/knowledge/terraform-essentials/)).

## Going further

- **Workers** for logic at the edge (redirects, header rewrites, A/B tests), and **R2** for S3-compatible storage without egress fees.
- **Load Balancing** with health checks across origins or regions.
- **Logpush** to ship request logs (with ray IDs, cache status and origin timings) to S3 or a log platform.
- **Spectrum** to proxy non-HTTP protocols (SSH, game servers, MQTT) on paid plans.
