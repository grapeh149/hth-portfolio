---
title: "Networking fundamentals for servers and the cloud: from CIDR to VPC design"
summary: The networking you have to know to work with servers. CIDR and subnetting, routing, NAT, TCP states, MTU, DNS, TLS and HTTP errors, load balancers and firewalls, then how to plan a VPC and its subnets. Ends with a layer-by-layer debugging order and advanced topics.
category: networking
tags: [Networking, TCP/IP, CIDR, VPC, AWS, Troubleshooting]
created: 2026-11-22
---

This note covers the concepts. The commands for checking them on a host are in [Linux for ops work](/knowledge/linux-server-essentials/#networking-from-the-host), and DNS has [its own note](/knowledge/dns-debugging-cloudflare/). The VPC section uses AWS names; GCP and Azure follow the same ideas under different names.

## The layers, and the tool for each

You rarely need the whole OSI model. Four layers cover day-to-day work, and each has its own tools:

| Layer | What lives there | Tools |
|---|---|---|
| 2, link | MAC addresses, ARP, switches, VLANs | `ip link`, `ip neigh` |
| 3, network | IP addresses, routing, ICMP | `ip addr`, `ip route`, `ping`, `mtr` |
| 4, transport | TCP and UDP ports, connections | `ss`, `nc`, `tcpdump` |
| 7, application | DNS, TLS, HTTP | `dig`, `openssl s_client`, `curl` |

Debug from the bottom up. Without a route, nothing above it can work; once a TCP connection opens, the problem is above layer 4. One caveat: many networks block ICMP, so a failing `ping` doesn't prove a host is down.

## IP addresses and CIDR

An IPv4 address is 32 bits. In `10.0.1.0/24`, the `/24` means the first 24 bits name the network and the remaining 8 bits number the hosts: 2⁸ = 256 addresses. Each step down in the prefix doubles the block.

| Prefix | Netmask | Addresses | Where you see it |
|---|---|---|---|
| `/32` | 255.255.255.255 | 1 | One host in a firewall rule or a route |
| `/28` | 255.255.255.240 | 16 | The smallest subnet AWS allows |
| `/24` | 255.255.255.0 | 256 | A classic LAN, a small public subnet |
| `/22` | 255.255.252.0 | 1,024 | |
| `/20` | 255.255.240.0 | 4,096 | The subnets of the AWS default VPC |
| `/19` | 255.255.224.0 | 8,192 | A private subnet for container workloads |
| `/16` | 255.255.0.0 | 65,536 | A whole VPC (the largest block AWS allows) |
| `/0` | 0.0.0.0 | all of them | The default route; "anywhere" in a firewall rule |

Not every address is usable. On a classic network the first address (network) and the last (broadcast) are taken, so a `/24` has 254 hosts. AWS [reserves five per subnet](https://docs.aws.amazon.com/vpc/latest/userguide/subnet-sizing.html), the first four and the last, so a `/24` gives 251 and a `/28` only 11.

### Reading a block

A block always starts at a multiple of its own size. A `/22` is 1,024 addresses, four times 256, so it spans four values of the third octet starting at a multiple of 4. `10.0.12.0/22` runs from `10.0.12.0` to `10.0.15.255`, and `10.0.13.0/22` isn't a valid network.

No need to do it in your head; Python is on almost every server:

```bash
python3 -c 'import ipaddress as i; n = i.ip_network("10.0.12.0/22"); print(n.network_address, n.broadcast_address, n.num_addresses, n.netmask)'
# 10.0.12.0 10.0.15.255 1024 255.255.252.0
python3 -c 'import ipaddress as i; print(i.ip_address("10.0.14.7") in i.ip_network("10.0.12.0/22"))'
# True
python3 -c 'import ipaddress as i; print(i.ip_network("10.20.0.0/16").overlaps(i.ip_network("172.17.0.0/16")))'
# False
```

`ip_network("10.0.13.0/22")` fails with "has host bits set", which makes it a quick check for typos in a subnet plan.

### Ranges worth knowing

| Range | What it is |
|---|---|
| `10.0.0.0/8` | Private (RFC 1918). The most room, the usual choice for VPCs |
| `172.16.0.0/12` | Private: `172.16.0.0` to `172.31.255.255`. Docker's default bridge (`172.17.0.0/16`) and the AWS default VPC (`172.31.0.0/16`) live here |
| `192.168.0.0/16` | Private. Used by home and office routers, so VPN users working from home often collide with it |
| `100.64.0.0/10` | Shared space for carrier-grade NAT (RFC 6598), also used by some VPNs |
| `127.0.0.0/8` | Loopback: this machine only |
| `169.254.0.0/16` | Link-local. Cloud instance metadata answers at `169.254.169.254` |

Docker takes address space for every network it creates: `172.17.0.0/16` for the default bridge, then `172.18.0.0/16`, `172.19.0.0/16` and so on for each Compose project. If your VPC, VPN or office uses those ranges, the Docker host loses its route to them. Move Docker somewhere else in `/etc/docker/daemon.json`; networks that already exist keep their ranges until you recreate them:

```json
{
  "bip": "10.200.0.1/24",
  "default-address-pools": [{ "base": "10.201.0.0/16", "size": 24 }]
}
```

## How a packet finds its way

When a host sends a packet to an IP address:

1. It looks for the most specific route that matches the destination (longest prefix match).
2. If that route says the destination is on a directly connected subnet, the host asks for the destination's MAC address with ARP and sends the frame straight to it.
3. Otherwise it sends the packet to the route's gateway. It uses ARP to find the gateway's MAC, while the destination IP in the packet stays the same.
4. Every router on the way does the same and decreases the TTL by one. `traceroute` and `mtr` use the TTL to make each hop reveal itself.

```text
$ ip route
default via 10.0.1.1 dev eth0
10.0.1.0/24 dev eth0 proto kernel scope link src 10.0.1.25
10.8.0.0/16 via 10.0.1.254 dev eth0

$ ip route get 10.8.3.4
10.8.3.4 via 10.0.1.254 dev eth0 src 10.0.1.25
```

`10.8.3.4` matches both `10.8.0.0/16` and the default route (`0.0.0.0/0`). The `/16` is more specific, so it wins. `ip neigh` shows the ARP table, the IP-to-MAC pairs the host has learned.

The mistakes behind most routing problems:

- **The reply needs a route too.** Routing works one direction at a time. A request can arrive fine while the reply leaves through another interface or gateway, where a stateful firewall drops it because it never saw the request. This asymmetric routing is common on hosts with two interfaces or behind a VPN.
- **A wrong netmask.** With `/16` instead of `/24`, a host thinks remote addresses are local, sends ARP requests nobody answers, and never uses its gateway.
- **A VPN pushes a route that covers your network.** Everything for that range now goes into the tunnel. Check `ip route` after connecting.

## NAT

- **Source NAT (masquerade)** lets many private hosts share one public IP for outbound traffic. The NAT device rewrites the source address and port, remembers the mapping (connection tracking), and sends replies back to the right host. Nothing outside can open a connection inward through it. In the cloud, that's the NAT gateway for private subnets.
- **Destination NAT (port forwarding)** sends traffic for a public IP and port to a private IP and port. Load balancers and `docker run -p` work this way.

What NAT changes for you:

- The server sees the NAT's address, not the client's. Behind a proxy or load balancer, the real client IP travels in `X-Forwarded-For` or the PROXY protocol.
- Everyone behind one NAT shares an IP, so rate limiting by IP can block a whole office at once.
- A NAT has a limited number of ports per destination. An [AWS NAT gateway](https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-basics.html) supports up to 55,000 simultaneous connections to each unique destination per IPv4 address; past that, new connections fail and the `ErrorPortAllocation` metric goes up.
- Linux keeps a table of tracked connections. On busy NAT hosts, Docker hosts and Kubernetes nodes it can fill up, and the kernel logs `nf_conntrack: table full, dropping packet`. Compare `/proc/sys/net/netfilter/nf_conntrack_count` with `nf_conntrack_max`.

## TCP and UDP

A TCP connection starts with a three-way handshake. In `tcpdump` the flags show up as `[S]` (SYN), `[S.]` (SYN-ACK) and `[.]` (ACK); `[R]` is a reset and `[F]` a FIN.

```text
client → server   SYN       "I'd like to connect"
server → client   SYN-ACK   "OK"
client → server   ACK       connection established
```

What you see on the wire tells you where to look:

- The SYN goes out and nothing comes back: something drops the packets (a firewall, a security group, routing). The client reports a **timeout**.
- The SYN is answered with RST: the host is reachable but nothing listens on that port. The client reports **connection refused**.
- The handshake completes, then everything hangs: look higher up, at TLS, the application, or the MTU (below).

### Connection states

`ss -tan` shows the state of every TCP connection:

```bash
ss -tan | awk 'NR>1 {print $1}' | sort | uniq -c | sort -rn   # connections per state
ss -tan state close-wait                                       # which connections are in CLOSE-WAIT
cat /proc/sys/net/ipv4/ip_local_port_range                     # ephemeral ports, 32768 60999 by default
```

| State (as `ss` prints it) | Meaning |
|---|---|
| `LISTEN` | A server socket waiting for connections |
| `ESTAB` | An open connection |
| `TIME-WAIT` | Kept for 60 seconds by the side that closed first. Thousands of them on a busy proxy or client are normal |
| `CLOSE-WAIT` | The other side closed, but the local application never closed its socket. If these pile up, the application leaks connections, and no kernel setting will fix it |
| `SYN-SENT` | Waiting for a reply to a SYN. Stuck here means the packets are being dropped |
| `SYN-RECV` | Half-open connections on a server. Lots of them: a SYN flood, or an application that can't accept connections fast enough |

Each outbound connection to the same destination IP and port needs its own local port, and by default there are about 28,000. An application that opens a new connection for every request, without keep-alive or a connection pool, can run out and gets `Cannot assign requested address`. Add connection pooling first; widening `ip_local_port_range` comes second.

UDP has no handshake and no connection. A closed UDP port answers with an ICMP "port unreachable" at best, often with nothing, so a UDP port test with `nc -zu` tells you little. DNS uses UDP port 53 and falls back to TCP 53 for large answers, so firewalls have to allow both.

### Ports to know

| Port | Service |
|---|---|
| 22/tcp | SSH |
| 53/udp, 53/tcp | DNS |
| 80/tcp, 443/tcp | HTTP, HTTPS (443/udp is HTTP/3) |
| 123/udp | NTP |
| 25, 465, 587/tcp | SMTP (many clouds block outbound 25 by default) |
| 3306/tcp | MySQL, MariaDB |
| 5432/tcp | PostgreSQL |
| 6379/tcp | Redis |
| 27017/tcp | MongoDB |
| 9092/tcp | Kafka |
| 2379-2380/tcp | etcd |
| 6443/tcp | Kubernetes API server |
| 9090, 9100, 3000/tcp | Prometheus, node_exporter, Grafana |
| 4789/udp | VXLAN |
| 51820/udp | WireGuard |

## MTU: small requests work, big ones hang

The MTU is the largest packet a link carries. Ethernet uses 1500 bytes; after 40 bytes of IP and TCP headers, that leaves 1460 bytes of data per packet (the MSS). Every tunnel adds headers of its own, so the path through a VPN, VXLAN or a PPPoE line has a smaller MTU: PPPoE leaves 1492, WireGuard defaults to 1420. Inside an AWS VPC, instances use 9001 (jumbo frames), but [traffic through an internet gateway or over a VPN](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/network_mtu.html) is limited to 1500.

When a packet is too big, the router that can't forward it sends back ICMP "fragmentation needed", and the sender switches to smaller packets (path MTU discovery). If a firewall blocks all ICMP, that message never arrives. The result is a distinctive pattern: ping works, SSH login works, small API calls work, but `git clone`, downloads, large responses or TLS handshakes with long certificate chains hang.

Test the path with packets that aren't allowed to be fragmented. `-s` is the payload; IP and ICMP headers add 28 bytes:

```bash
ping -c 3 -M do -s 1472 10.0.2.15     # 1500-byte packets
ping -c 3 -M do -s 1464 10.0.2.15     # 1492 bytes, what a PPPoE line carries
tracepath -n 10.0.2.15                # the path MTU (pmtu), hop by hop
```

On a home fiber line that uses PPPoE, `-s 1472` fails and `-s 1464` goes through. Fixes, best first: let ICMP "fragmentation needed" (type 3, code 4) through your firewalls, lower the MTU on the tunnel interface, or clamp the TCP MSS on the router or VPN gateway (`iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu`).

## DNS, TLS and HTTP status codes

The DNS records you'll actually use:

| Record | Use |
|---|---|
| `A` / `AAAA` | Name to IPv4 / IPv6 address |
| `CNAME` | Name to another name. It can't share a name with other records, so it can't sit at the zone apex (`example.com`); providers offer flattening or alias records for that |
| `MX` | Mail servers for the domain |
| `TXT` | Free text: SPF, DKIM, domain verification |
| `NS` | The nameservers that are authoritative for a zone |
| `PTR` | Reverse lookup, IP to name |
| `CAA` | Which certificate authorities may issue certificates for the domain |

Before a migration, lower the TTL (to 300 seconds, for example) at least one old TTL ahead of time, so the switch takes effect quickly. And remember that `dig` asks DNS servers directly, while applications go through `/etc/nsswitch.conf`, which normally reads `/etc/hosts` first. To see what an application will get, use `getent hosts name`.

For TLS, check what the server actually presents:

```bash
# Which certificate, who issued it, when it expires
openssl s_client -connect example.com:443 -servername example.com </dev/null 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
curl -svI https://example.com 2>&1 | grep -iE 'subject|issuer|expire'
```

`-servername` sends SNI, the name of the site you want. Without it, a server that hosts many sites may hand you its default certificate. The usual failures are an expired certificate, a name that doesn't match, a server clock that's wrong, and a missing intermediate certificate. That last one is sneaky: browsers often fill in the missing intermediate themselves, while curl, Java and most libraries don't, so "it works in the browser" proves little.

HTTP status codes, as you see them behind nginx or a load balancer:

| Code | Usually means |
|---|---|
| 301, 302, 307, 308 | Redirects. A redirect loop often comes from TLS ending at the load balancer while the app ignores `X-Forwarded-Proto` and keeps redirecting to HTTPS |
| 401 / 403 | Not authenticated / authenticated but not allowed, or blocked by a WAF or IP rule |
| 404 | A wrong path, or the request reached the wrong virtual host |
| 429 | Rate limited |
| 499 | nginx only: the client closed the connection before the response was ready, often because its timeout is shorter than the work |
| 500 | The application failed. Read its logs |
| 502 | The proxy got no valid response from upstream: the app is down, refused the connection, or crashed mid-response |
| 503 | No healthy upstream, overload, or maintenance |
| 504 | The upstream didn't answer within the proxy's timeout: a slow app or database, or a timeout shorter than the work |

## Load balancers and firewalls

- **Layer 4** load balancers (AWS NLB, a TCP proxy) forward TCP or UDP without looking inside and can keep the client's IP. **Layer 7** load balancers (AWS ALB, nginx, Envoy) understand HTTP: they route by host and path, end TLS, and add `X-Forwarded-For` and `X-Forwarded-Proto`.
- **Trust `X-Forwarded-For` only from your own proxies.** Clients can send that header themselves. In nginx, `set_real_ip_from` lists the trusted proxies and `real_ip_header X-Forwarded-For` reads the client IP from them.
- **Keep health checks cheap.** A health check that also queries the database takes every target out of rotation at once when the database has a hiccup. Check that the process is up and serving; leave deep dependency checks to monitoring.
- **Stateful firewalls** track connections: allow inbound 443 and the replies go back out on their own. Linux netfilter with conntrack and AWS security groups work this way. **Stateless firewalls** judge every packet alone, so you need rules for both directions, including the ephemeral ports that replies use. AWS network ACLs and many router ACLs work this way.
- Deny inbound by default, then allow only the ports you need, from the narrowest source you can.

## Designing a VPC

A VPC is a private network in one region with its own address range. It's divided into subnets, and each subnet sits in a single availability zone (AZ). What makes a subnet public or private is its route table, nothing else.

### Choose the CIDR

Changing a VPC's range after resources live in it means rebuilding, so this decision deserves an hour of thought:

- **No overlap with anything you might ever connect to**: other VPCs (peering and Transit Gateway refuse overlapping ranges), the office network, VPN clients, on-premises networks, other clouds, Docker's `172.17.0.0/16`, and the pod and service ranges of your Kubernetes clusters.
- **Avoid the defaults everyone uses.** `10.0.0.0/16` is the first suggestion in every tutorial, and `192.168.x.x` sits behind every home router. Something like `10.20.0.0/16` for production and `10.21.0.0/16` for staging is far less likely to collide.
- **Go big.** Private addresses cost nothing, and running out is expensive. On EKS with the AWS VPC CNI, every pod takes a VPC IP address, so container subnets fill up much faster than the number of servers suggests.
- **Write the plan down**, as a table in the repo or in an IPAM tool, so the next VPC doesn't overlap this one. AWS accepts [VPC blocks](https://docs.aws.amazon.com/vpc/latest/userguide/vpc-cidr-blocks.html) from `/16` to `/28`, and you can add secondary CIDR blocks later if you run out.

### Subnets: tiers × availability zones

Split the VPC into tiers by what needs to reach the internet, and repeat each tier in every AZ you use: at least two, three for production. One plan for `10.20.0.0/16` across three AZs:

| Subnet | CIDR | Usable on AWS | What goes there |
|---|---|---|---|
| public-a / b / c | `10.20.0.0/24`, `10.20.1.0/24`, `10.20.2.0/24` | 251 each | Load balancers, NAT gateways, a bastion if you keep one |
| data-a / b / c | `10.20.16.0/24`, `10.20.17.0/24`, `10.20.18.0/24` | 251 each | RDS, ElastiCache. No route to the internet |
| app-a / b / c | `10.20.32.0/19`, `10.20.64.0/19`, `10.20.96.0/19` | 8,187 each | EC2, ECS tasks, EKS nodes and pods |
| reserved | `10.20.128.0/17` | | Half the VPC, kept free for a new tier, AZ or cluster |

- Public subnets stay small; only things that need a public address live there.
- The app tier gets the most room, because that's where autoscaling and containers grow.
- Each tier sits in its own aligned block (`10.20.0.0/20` for public, `10.20.16.0/20` for data), so a single route or firewall rule can cover a whole tier, and a fourth AZ fits without renumbering.
- RDS needs a DB subnet group with subnets in at least two AZs, even for a single instance.

In Terraform, `cidrsubnet()` computes the same plan, so nobody types addresses by hand:

```hcl
locals {
  vpc_cidr = "10.20.0.0/16"
  azs      = ["ap-southeast-1a", "ap-southeast-1b", "ap-southeast-1c"]

  public = [for i, az in local.azs : cidrsubnet(local.vpc_cidr, 8, i)]      # /24: 10.20.0.0, 10.20.1.0, 10.20.2.0
  data   = [for i, az in local.azs : cidrsubnet(local.vpc_cidr, 8, 16 + i)] # /24: 10.20.16.0, 10.20.17.0, 10.20.18.0
  app    = [for i, az in local.azs : cidrsubnet(local.vpc_cidr, 3, 1 + i)]  # /19: 10.20.32.0, 10.20.64.0, 10.20.96.0
}
```

`cidrsubnet(prefix, newbits, netnum)` adds `newbits` to the prefix length (`/16` + 8 = `/24`) and returns block number `netnum`.

### Route tables

```text
public-rt     (public-a, public-b, public-c)
  10.20.0.0/16   local
  0.0.0.0/0      igw-…      internet gateway

app-rt-a      (app-a; one table per AZ)
  10.20.0.0/16   local
  0.0.0.0/0      nat-…      NAT gateway in public-a
  pl-… (S3)      vpce-…     S3 gateway endpoint

data-rt       (data-a, data-b, data-c)
  10.20.0.0/16   local      nothing else: no route to the internet
```

- The `local` route covers the whole VPC and can't be removed, so every subnet can reach every other one. Tiers are kept apart by security groups, not by routes.
- A subnet is public because it routes `0.0.0.0/0` to an internet gateway. An instance in it is only reachable from the internet if it also has a public IP.
- Put a NAT gateway in each AZ and point each app subnet at the one in its own AZ. A single NAT gateway is cheaper, but when its AZ fails, every private subnet loses outbound access, and traffic from the other AZs pays for crossing zones.

### Security groups and NACLs

Security groups are stateful and attach to each network interface. A rule can point at another security group instead of an IP range, which keeps rules correct while autoscaling changes the addresses:

```text
alb-sg   inbound 443    from 0.0.0.0/0
app-sg   inbound 8080   from alb-sg
db-sg    inbound 5432   from app-sg
```

Only the load balancer faces the internet, only the app talks to the database, and nothing needs editing as instances come and go. Outbound is open by default; tighten it where the data is sensitive.

Network ACLs apply to whole subnets, are stateless, and evaluate numbered rules in order, with explicit denies. The default NACL allows everything, which is usually fine. If you write your own, remember the return traffic: allow the ephemeral port range (1024-65535) in the opposite direction, or replies get dropped.

### Endpoints, access and connecting networks

- **Gateway endpoints for S3 and DynamoDB** are free and keep that traffic off the NAT gateway, which charges per GB processed. Pulling large files from S3 through NAT is a classic surprise on the bill. Other services (ECR, Secrets Manager, SSM...) have interface endpoints, which cost per hour and per GB but keep traffic private. ECR needs the S3 endpoint too, because image layers are stored in S3.
- **Reach private instances with SSM Session Manager** instead of a bastion with port 22 open: no inbound rule, no SSH keys to hand out, access controlled by IAM, and sessions can be logged to CloudWatch or S3. The instance needs the SSM agent, an IAM role, and a path to the SSM endpoints (through NAT or interface endpoints).
- **Connecting networks.** VPC peering links two VPCs and isn't transitive: A–B plus B–C doesn't give you A–C. Transit Gateway is a hub that routes between many VPCs and VPNs. Site-to-Site VPN and Direct Connect reach on-premises networks. All of them need non-overlapping ranges, which is why choosing the CIDR comes first.
- **VPC Flow Logs** record accepted and rejected traffic for each network interface. A `REJECT` for the source, destination and port you're testing means a security group or NACL dropped it:

```text
2 123456789012 eni-0a1b2c3d 10.20.33.10 10.20.16.25 49152 5432 6 1 60 1795300000 1795300060 REJECT OK
```

The fields, in order: version, account, interface, source, destination, source port, destination port, protocol (6 = TCP), packets, bytes, start, end, action, log status.

- **Private DNS names** (Route 53 private hosted zones) need both `enableDnsSupport` and `enableDnsHostnames` turned on for the VPC.

## Debugging, layer by layer

When A can't talk to B, go in this order and stop at the first step that fails:

1. **Name.** Does the name resolve to the address you expect, from A? `dig +short name`, `getent hosts name`.
2. **Route.** `ip route get <B's IP>` on A: the right interface and gateway? Is there a route back from B?
3. **Path.** `mtr -rwc 20 <B's IP>` shows where packets stop. A hop that shows `???` while later hops answer is only rate-limiting ICMP, not dropping traffic.
4. **Port.** `nc -zv <B> <port>`: open, refused or timeout?
5. **Firewalls on the way.** The host firewall on B, security groups on both sides, NACLs, on-premises firewalls. Flow Logs show `REJECT`.
6. **Listening.** On B, `ss -tlnp`: is the service on the right port, bound to an address A can reach?
7. **Above TCP.** TLS (`openssl s_client`), HTTP (`curl -v`), then the application's logs.
8. **Capture on both ends.** Run `sudo tcpdump -ni any host <other side> and port <port>` on A and B at the same time. If packets leave A and never reach B, the problem is in between. `-w capture.pcap` saves them for Wireshark.

## Going further

- **IPv6.** 128-bit addresses, a `/64` per subnet, no NAT, dual-stack VPCs. Since February 2024 AWS charges for every public IPv4 address, which makes IPv6 worth learning.
- **BGP.** How networks announce routes to each other: the internet itself, AWS Direct Connect, and Site-to-Site VPN with dynamic routing.
- **Overlay networks.** VXLAN and Geneve carry layer 2 over layer 3. Kubernetes CNIs (Calico, Cilium, AWS VPC CNI) use overlays or native routing to give every pod an IP.
- **eBPF and XDP.** Packet processing inside the kernel; Cilium uses it for networking, load balancing and network policy.
- **Anycast and CDNs.** One IP announced from many locations so users reach the nearest one. That's how Cloudflare's edge works.
- **QUIC and HTTP/3.** HTTP over UDP 443, with TLS built in.
- **Data center networks.** Spine-leaf designs, ECMP, LACP bonding, VLAN trunks.
- **HPC networking.** RDMA, RoCE v2 and InfiniBand, and lossless Ethernet (PFC, ECN) for low-latency clusters.
- **Books.** *Computer Networking: A Top-Down Approach* by Kurose and Ross for the foundations, *TCP/IP Illustrated, Volume 1* for how the protocols really behave.
