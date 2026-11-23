---
title: "DNS debugging: how an answer is found, the records you'll use, stale nameservers, and Cloudflare error 1000"
summary: How a name is resolved from the application through resolvers to the authoritative servers, the DNS records you'll actually use, dig commands that tell you which layer an answer came from, a real case (thaihuyhoang.me moving to Cloudflare Pages, with a leftover zone and error 1000), and a symptom-to-cause table.
category: networking
tags: [DNS, Cloudflare, dig, Troubleshooting]
created: 2026-11-21
updated: 2026-11-23
---

For anyone who changes DNS records or moves a domain and needs to know why some people still see the old site; it assumes the IP basics in [Networking fundamentals](/knowledge/networking-fundamentals/). Every `dig` and `curl` output here was re-run on 2026-11-23 (BIND `dig` 9.18) against this site's real domain. The SERVFAIL and DNSSEC row of the table at the end follows the `dig` documentation and wasn't reproduced.

## How an answer is found

```plaintext
 application: getaddrinfo("thaihuyhoang.me")
     │  /etc/hosts first, then DNS (order: /etc/nsswitch.conf)
     ▼
┌──────────────────────┐  caches every answer for its TTL
│ recursive resolver   │  (home router, ISP, 1.1.1.1, 8.8.8.8)
└──┬───────┬───────┬───┘
   │1      │2      │3
   ▼       ▼       ▼
 root    .me TLD  authoritative nameservers
 "ask    "ask     lina/cody.ns.cloudflare.com:
 .me"    lina,    "A 104.21.65.74, A 172.67.189.40"
         cody"
```

- The **TLD** servers (here `.me`) hold the **delegation**: which nameservers are authoritative for the domain. The registrar sets it. This is the source of truth for "who answers for this domain".
- The **authoritative nameservers** hold the actual records.
- **Recursive resolvers** do the walk above on the client's behalf and **cache** both the delegation and the records for as long as each TTL allows. Two clients asking two resolvers can get different answers for hours, and both resolvers are behaving correctly.
- A **zone** is the set of records one provider holds for a domain; the zone's **apex** is the bare domain (`thaihuyhoang.me`, without `www`).

## The records you'll actually use

| Record | Use |
|---|---|
| `A` / `AAAA` | Name to IPv4 / IPv6 address |
| `CNAME` | Name to another name. It can't share a name with other records, so it can't sit at the apex; providers offer flattening or alias records for that |
| `MX` | Mail servers for the domain; the target must be a name with `A`/`AAAA` records, not a CNAME and not a proxied record |
| `TXT` | Free text: SPF, DKIM, domain verification |
| `NS` | The nameservers that are authoritative for a zone |
| `SOA` | Zone metadata; its last field is how long resolvers cache a "no such name" answer (1800 seconds for this zone) |
| `PTR` | Reverse lookup, IP to name |
| `CAA` | Which certificate authorities may issue certificates for the domain |

- **Before a migration, lower the TTL** (to 300 seconds, for example) at least one old TTL ahead of time, so the switch takes effect quickly.
- **`dig` asks DNS servers directly, applications don't.** They go through `/etc/nsswitch.conf`, which normally reads `/etc/hosts` first, and some runtimes (the JVM, for one) cache answers themselves. To see what an application will get, use `getent hosts thaihuyhoang.me`.

## Asking each layer directly

```bash
# 1. The delegation, straight from a TLD server (no recursion, no cache)
dig +norec @a0.nic.me thaihuyhoang.me NS +noall +authority

# 2. The records, straight from an authoritative nameserver
dig +norec @lina.ns.cloudflare.com thaihuyhoang.me A +noall +answer

# 3. What a resolver has cached; the second column is the remaining TTL
dig @1.1.1.1 thaihuyhoang.me A +noall +answer
dig @8.8.8.8 thaihuyhoang.me NS +noall +answer

# 4. The whole walk from the root, as in the diagram
dig +trace thaihuyhoang.me A

# 5. DNS over HTTPS, in case something on the local network rewrites port 53
curl -s 'https://dns.google/resolve?name=thaihuyhoang.me&type=A'

# 6. Send a request to one specific IP, ignoring DNS
curl -sI --resolve thaihuyhoang.me:443:104.21.65.74 https://thaihuyhoang.me/
```

Real output:

```text
$ dig +norec @a0.nic.me thaihuyhoang.me NS +noall +authority
thaihuyhoang.me.	3600	IN	NS	lina.ns.cloudflare.com.
thaihuyhoang.me.	3600	IN	NS	cody.ns.cloudflare.com.
$ dig @8.8.8.8 thaihuyhoang.me NS +noall +answer
thaihuyhoang.me.	21600	IN	NS	cody.ns.cloudflare.com.
thaihuyhoang.me.	21600	IN	NS	lina.ns.cloudflare.com.
$ curl -sI --resolve thaihuyhoang.me:443:104.21.65.74 https://thaihuyhoang.me/
HTTP/2 200
server: cloudflare
cf-ray: a5ef0e797991fe19-SIN
```

The TLD gives out the delegation with a TTL of 3600 seconds, but 8.8.8.8 had cached the zone's own `NS` records, whose TTL is 21600 seconds (6 hours). A nameserver change can therefore take hours to reach everyone, even after the registrar is updated.

An ISP's resolver usually answers only its own customers: from another network, `dig @123.23.23.23` (VNPT) failed with `communications error ... connection refused`.

## A real case: thaihuyhoang.me moving to Cloudflare Pages

When this site moved to Cloudflare Pages, public resolvers (1.1.1.1, 8.8.8.8) sent the domain to Cloudflare, but the home network kept sending it to an old server that returned `502 Bad Gateway`. On top of that, Cloudflare answered with **error 1000: DNS points to prohibited IP**. Two separate problems:

1. **The domain existed as two zones in two Cloudflare accounts**, each with its own pair of nameservers; only one pair (lina/cody) was set at the registrar.
2. **In the live zone, the `A` records for `@` and `www` pointed at Cloudflare's own IP addresses.**

What each taught:

- **`dig NS` through your own resolver can be stale.** The router returned the old nameserver pair from its cache. Asking the TLD directly (command 1) showed the real delegation.
- **A leftover zone keeps answering.** The zone that is no longer delegated still answers as if it were authoritative, with its own nameservers and the old server's address. Re-checked today:

```text
$ dig +norec @ullis.ns.cloudflare.com thaihuyhoang.me NS +noall +answer
thaihuyhoang.me.	86400	IN	NS	ullis.ns.cloudflare.com.
thaihuyhoang.me.	86400	IN	NS	yoxall.ns.cloudflare.com.
$ dig +norec @ullis.ns.cloudflare.com thaihuyhoang.me A +noall +answer
thaihuyhoang.me.	300	IN	A	159.198.x.x                # the old server
```

  A resolver that once learned this pair (TTL 86400, a full day) keeps going back to it, so restarting the home router changed nothing. The fix is to **delete the leftover zone**; once the old nameservers stop answering for the domain, resolvers fall back to the delegation from the TLD.
- **Error 1000 means a proxied record points at Cloudflare itself.** It's easy to copy the `104.21.x.x` / `172.67.x.x` addresses from `nslookup` into an `A` record. For Pages, delete those records and add the domain under **Pages → Custom domains**; Cloudflare then creates `CNAME → <project>.pages.dev` itself.
- **Proxied records hide the origin.** With the orange cloud on, authoritative servers return Cloudflare IPs (the live zone above); with it off, the origin IP (the leftover zone). That difference tells you at a glance which zone answered. More on proxying in [Cloudflare for operations](/knowledge/cloudflare-operations/).

## Symptom to cause

| Symptom | Likely cause | Check |
|---|---|---|
| One network sees the old site, others see the new one | That network's resolver still caches the old record | `dig @<that resolver> name +noall +answer`: the second column is the time left; wait it out or flush that resolver |
| After a nameserver change, some resolvers still use the old nameservers | The old zone still answers and its `NS` records have a long TTL | `dig +norec @<old ns> name NS`; delete the old zone |
| `dig` gives the right answer, the application doesn't | `/etc/hosts`, `nsswitch.conf`, or a cache inside the application | `getent hosts name`; restart the application |
| `NXDOMAIN` right after creating a record | A typo, the record created in the wrong zone, or a cached "no such name" (the SOA's last field) | `dig +norec @<authoritative ns> name` |
| `SERVFAIL` from validating resolvers only | Broken DNSSEC, for example a `DS` record at the registrar that no longer matches the zone | `dig +cd name` (checking disabled) answers while plain `dig` fails; `dig +trace` |
| Cloudflare error 1000 | A proxied record points at a Cloudflare IP | Point it at the real origin, or use the Pages custom domain flow |
| Mail stopped after enabling the proxy | The `MX` target is a proxied name; Cloudflare proxies only HTTP(S) | Set the mail host's record to DNS only |

## Going further

- **DNSSEC**: how `DS` and `DNSKEY` records chain trust from the root, and why a registrar change can break it.
- **Negative caching** (RFC 2308) and why "it doesn't exist" can be cached as long as "it exists".
- **Split-horizon DNS**: different answers inside and outside a network, for example AWS Route 53 private hosted zones ([VPC design](/knowledge/vpc-design/)).
- **Monitoring DNS**: check the delegation and key records from outside your network (a blackbox exporter DNS probe), and alert on expiry of the domain itself.
- **`dig` versus `kdig` and `drill`**: other clients, with DNS over TLS and HTTPS support built in.
