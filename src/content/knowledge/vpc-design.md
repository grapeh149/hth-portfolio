---
title: "Designing a VPC: CIDR, subnets, route tables and security groups"
summary: How to plan a VPC that won't need rebuilding. Choosing a CIDR that never collides, a subnet plan by tier and availability zone (with Terraform's cidrsubnet), route tables that make a subnet public or private, security groups that reference each other, endpoints, private access without SSH, and the usual connectivity failures with their fixes.
category: cloud
tags: [AWS, VPC, Networking, Subnets, Security groups, Terraform]
created: 2026-11-23
---

For anyone setting up or reviewing a network on AWS. It assumes CIDR notation, routing and NAT from [Networking fundamentals](/knowledge/networking-fundamentals/). Names are AWS's; GCP and Azure follow the same ideas. The subnet arithmetic was checked with Python's `ipaddress` module and Terraform's `cidrsubnet()`, and the limits against the AWS VPC documentation (November 2026).

## What a VPC is

A **VPC** (virtual private cloud) is a private network in one region with its own address range. It's divided into subnets, and each subnet sits in a single **availability zone** (AZ), one of the region's physically separate data centers. What makes a subnet public or private is its route table, nothing else.

## Choose the CIDR

Changing a VPC's range after resources live in it means rebuilding, so this decision deserves an hour of thought:

- **No overlap with anything you might ever connect to**: other VPCs (peering and Transit Gateway refuse overlapping ranges), the office network, VPN clients, on-premises networks, other clouds, Docker's `172.17.0.0/16`, and the pod and service ranges of your Kubernetes clusters.
- **Avoid the defaults everyone uses.** `10.0.0.0/16` is the first suggestion in every tutorial, and `192.168.x.x` sits behind every home router. Something like `10.20.0.0/16` for production and `10.21.0.0/16` for staging is far less likely to collide.
- **Go big.** Private addresses cost nothing, and running out is expensive. On EKS with the AWS VPC CNI, every pod takes a VPC IP address, so container subnets fill up much faster than the number of servers suggests.
- **Write the plan down**, as a table in the repo or in an IPAM tool, so the next VPC doesn't overlap this one. AWS accepts [VPC blocks](https://docs.aws.amazon.com/vpc/latest/userguide/vpc-cidr-blocks.html) from `/16` to `/28`, and you can add secondary CIDR blocks later if you run out.

## Subnets: tiers × availability zones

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

## Route tables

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

## Security groups and NACLs

Security groups are stateful (replies to allowed traffic pass automatically) and attach to each network interface. A rule can point at another security group instead of an IP range, which keeps rules correct while autoscaling changes the addresses:

```text
alb-sg   inbound 443    from 0.0.0.0/0
app-sg   inbound 8080   from alb-sg
db-sg    inbound 5432   from app-sg
```

Only the load balancer faces the internet, only the app talks to the database, and nothing needs editing as instances come and go. Outbound is open by default; tighten it where the data is sensitive.

Network ACLs apply to whole subnets, are stateless, and evaluate numbered rules in order, with explicit denies. The default NACL allows everything, which is usually fine. If you write your own, remember the return traffic: allow the ephemeral port range (1024-65535) in the opposite direction, or replies get dropped.

## Endpoints, access and connecting networks

- **Gateway endpoints for S3 and DynamoDB** are free and keep that traffic off the NAT gateway, which charges per GB processed. Pulling large files from S3 through NAT is a classic surprise on the bill. Other services (ECR, Secrets Manager, SSM...) have interface endpoints, which cost per hour and per GB but keep traffic private. ECR needs the S3 endpoint too, because image layers are stored in S3.
- **Reach private instances with SSM Session Manager** instead of a bastion with port 22 open: no inbound rule, no SSH keys to hand out, access controlled by IAM, and sessions can be logged to CloudWatch or S3. The instance needs the SSM agent, an IAM role, and a path to the SSM endpoints (through NAT or interface endpoints).
- **Connecting networks.** VPC peering links two VPCs and isn't transitive: A–B plus B–C doesn't give you A–C. Transit Gateway is a hub that routes between many VPCs and VPNs. Site-to-Site VPN and Direct Connect reach on-premises networks. All of them need non-overlapping ranges, which is why choosing the CIDR comes first.
- **VPC Flow Logs** record accepted and rejected traffic for each network interface. A `REJECT` for the source, destination and port you're testing means a security group or NACL dropped it (stray packets that arrive after a connection has closed are logged as `REJECT` too). A record in the default format (values are illustrative, not from a real account):

```text
2 123456789012 eni-0a1b2c3d 10.20.33.10 10.20.16.25 49152 5432 6 1 60 1795300000 1795300060 REJECT OK
```

The fields, in order: version, account, interface, source, destination, source port, destination port, protocol (6 = TCP), packets, bytes, start, end, action, log status.

- **Private DNS names** (Route 53 private hosted zones) need both `enableDnsSupport` and `enableDnsHostnames` turned on for the VPC.

## When traffic doesn't flow

| Symptom | Check, in this order |
|---|---|
| A private instance can't reach the internet (package installs and API calls time out) | The subnet's route table sends `0.0.0.0/0` to a NAT gateway; that NAT gateway sits in a **public** subnet and has an Elastic IP; the security group allows the outbound traffic; a custom NACL allows the return ports (1024-65535) |
| An instance in a public subnet can't be reached from the internet | It has a public IP or Elastic IP; the subnet routes `0.0.0.0/0` to the internet gateway; the security group allows the port from your source; the process listens on `0.0.0.0`, not `127.0.0.1` |
| The app times out connecting to the database | The database's security group allows the port **from the app's security group**; the database name resolves to a private IP from the app (`getent hosts <endpoint>`); Flow Logs show `REJECT`? |
| ECS tasks or EKS nodes in subnets without NAT can't pull images | Interface endpoints `ecr.api` and `ecr.dkr` with private DNS enabled, **plus** the S3 gateway endpoint (image layers live in S3), plus `logs` if tasks send logs to CloudWatch; the endpoints' security group allows 443 from the tasks |
| Names in a Route 53 private hosted zone don't resolve | The zone is associated with this VPC, and both `enableDnsSupport` and `enableDnsHostnames` are on |
| Peering or Transit Gateway is up but nothing passes | Both sides have a route to the other's CIDR (routes aren't added for you), the security groups allow the other CIDR, and the ranges don't overlap |
| The NAT gateway bill or `ErrorPortAllocation` jumps | Traffic to S3 or DynamoDB through NAT (add the gateway endpoints), or too many connections to one destination ([NAT limits](/knowledge/networking-fundamentals/#nat)) |

For anything else, follow the [layer-by-layer order](/knowledge/networking-fundamentals/#debugging-layer-by-layer) and confirm with Flow Logs.

## Going further

- **IPv6.** Dual-stack VPCs give every subnet a `/64`; private subnets use an egress-only internet gateway instead of NAT. Public IPv4 addresses are billed hourly since February 2024, which makes this worth planning for.
- **IPAM.** Amazon VPC IPAM hands out non-overlapping CIDRs to accounts and regions and tracks usage, replacing the spreadsheet once you have many VPCs.
- **Transit Gateway and Cloud WAN.** Hub-and-spoke routing between many VPCs, accounts and on-premises networks, with separate route tables to keep environments apart.
- **PrivateLink.** Publishing a service behind a Network Load Balancer so other VPCs reach it through an interface endpoint, without peering or overlapping-range problems.
- **Traffic inspection.** AWS Network Firewall or Gateway Load Balancer with third-party appliances for egress filtering by domain and centralised inspection.
