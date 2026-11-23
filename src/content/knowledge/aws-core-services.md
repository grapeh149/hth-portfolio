---
title: "AWS core services for DevOps: IAM, EC2 and EBS, S3, load balancers, Route 53, CloudWatch, and the cost traps"
summary: The AWS knowledge that comes up in every project. Keeping an account safe, how IAM decides allow or deny and how to debug AccessDenied, EC2 and EBS details that cause incidents, S3 defaults and lifecycle, ALB and NLB, Route 53, CloudWatch and CloudTrail, and where the bill usually surprises you.
category: cloud
tags: [AWS, IAM, EC2, S3, CloudWatch, Cost]
created: 2026-11-22
---

For engineers who build or run workloads on AWS; it assumes [networking basics](/knowledge/networking-fundamentals/). Nothing here was run against a real AWS account: facts and limits were checked against the AWS documentation in November 2026, and the CLI options against AWS CLI 2.36. Prices are on-demand list prices and differ by region. VPC and subnet design is in [Designing a VPC](/knowledge/vpc-design/), and RDS in [PostgreSQL for operations](/knowledge/postgresql-operations/#what-is-different-on-rds).

## Before anything else: account hygiene

- **Lock away the root user**: MFA on, no access keys, used only for the few tasks that require it.
- **People sign in through IAM Identity Center** (SSO) and get short-lived credentials per account and role. Avoid IAM users with long-lived access keys for humans.
- **Workloads use roles**: an instance profile for EC2, Pod Identity or IRSA on EKS, task roles on ECS, OIDC for CI ([GitLab example](/knowledge/gitlab-ci-runners/#oidc-instead-of-stored-cloud-keys)).
- **Separate accounts per environment** (at least production and non-production) under AWS Organizations. An account is the strongest isolation boundary AWS has; service control policies (SCPs) set guardrails for whole accounts.
- **CloudTrail on, budgets on**: an organization trail to S3 for a record of every API call, and AWS Budgets alerts so a mistake shows up in days, not on the monthly invoice.

## IAM

### How a request is allowed or denied

1. By default, everything is **denied**.
2. An **explicit `Deny`** in any applicable policy wins over everything.
3. Otherwise the request needs an **`Allow`** in an identity policy (attached to the user or role) or in a resource policy (a bucket policy, a KMS key policy, a Secrets Manager resource policy).
4. Guardrails can only take permissions away: SCPs and resource control policies from Organizations, permission boundaries, and session policies. They never grant anything.
5. **Across accounts, both sides must allow**: the caller's identity policy and the resource's policy (or the trust policy of the role being assumed).

The same logic as a flow (simplified; the full order is in AWS's *Policy evaluation logic*):

```plaintext
 request (who, action, resource)
    │
    ▼
 1. Explicit Deny in any
    applicable policy?         ── yes ─► DENY
    │ no
    ▼
 2. Guardrails allow it?
    SCP, RCP, permissions
    boundary, session policy   ── no ─► DENY
    │ yes
    ▼
 3. Allow in an identity policy
    or the resource's policy?  ── no ─► DENY (implicit)
    │ yes
    ▼
 ALLOW
 Across accounts, step 3 must pass on both sides.
```

Roles have two separate policies: the **trust policy** decides who may assume the role, and the **permissions policies** decide what the role may do.

### A least-privilege policy

An application that reads uploads from one S3 prefix and reads one secret:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadUploads",
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::my-app-bucket/uploads/*"
    },
    {
      "Sid": "ListUploads",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::my-app-bucket",
      "Condition": { "StringLike": { "s3:prefix": ["uploads/*"] } }
    },
    {
      "Sid": "ReadDbSecret",
      "Effect": "Allow",
      "Action": "secretsmanager:GetSecretValue",
      "Resource": "arn:aws:secretsmanager:ap-southeast-1:123456789012:secret:prod/app/db-??????"
    }
  ]
}
```

- **Object actions and bucket actions take different ARNs**: `s3:GetObject` applies to `bucket/key` (hence `/*`), while `s3:ListBucket` applies to the bucket itself. Mixing them up is the most common reason an S3 policy "doesn't work".
- **Secrets Manager adds six random characters** to every secret's ARN. Match them with `-??????`, as AWS recommends; `-*` would also match a different secret named `prod/app/db-old`.
- Start from the actions the application actually calls. IAM Access Analyzer can generate a policy from CloudTrail activity and shows unused permissions.

### Profiles and roles on your machine

`aws configure sso` writes something like this to `~/.aws/config`:

```ini
[sso-session company]
sso_start_url = https://company.awsapps.com/start
sso_region = ap-southeast-1
sso_registration_scopes = sso:account:access

[profile prod-admin]
sso_session = company
sso_account_id = 111122223333
sso_role_name = AdministratorAccess
region = ap-southeast-1

# A role assumed on top of the SSO session, for deployments
[profile prod-deploy]
role_arn = arn:aws:iam::111122223333:role/deploy
source_profile = prod-admin
region = ap-southeast-1
```

```bash
aws sso login --profile prod-admin
aws sts get-caller-identity --profile prod-deploy   # which account and role am I really using?
```

### Debugging AccessDenied

1. **Who am I?** `aws sts get-caller-identity`. Many "permission" problems are the wrong profile, account or region.
2. **Read the whole error.** Most services say why: `… is not authorized to perform: s3:GetObject on resource: … because no identity-based policy allows the s3:GetObject action`, or `… with an explicit deny in a service control policy`. The policy type in the message tells you where to look.
3. **Check the resource side**: bucket policy, KMS key policy (an encrypted object also needs `kms:Decrypt` on its key), VPC endpoint policy, and for cross-account access, both accounts.
4. **CloudTrail** records the denied call with its exact action and resource; the IAM policy simulator tests a policy against an action without calling it.

## EC2 and EBS

- **Instance names** read as family, generation, attributes and size: `m7g.large` is general purpose (`m`), 7th generation, Graviton/ARM (`g`). `c` is compute-optimized, `r` memory-optimized, `t` burstable.
- **Burstable instances** (`t3`, `t3a`, `t4g`) **launch in unlimited mode by default**: a busy instance doesn't slow down when its CPU credits run out, it bills extra per vCPU-hour instead. A `t3` that sits at high CPU all month can cost more than a `c` or `m` instance of the same size.
- **Require IMDSv2.** The instance metadata service at `169.254.169.254` hands out the instance role's credentials; IMDSv2 requires a session token, which blocks the classic SSRF attack that steals them. The hop limit of the token response decides whether containers on a bridge network can get the instance role's credentials: with 1 they can't, with 2 they can. At launch it defaults to 2 for AMIs flagged `ImdsSupport: v2.0`, such as Amazon Linux 2023, and to 1 otherwise, so set it explicitly: 1 unless containers genuinely need the instance role.

```bash
aws ec2 modify-instance-metadata-options --instance-id i-0123456789abcdef0 \
  --http-tokens required --http-put-response-hop-limit 1
aws ec2 modify-instance-metadata-defaults --http-tokens required   # default for new instances in this region

# From inside the instance
TOKEN=$(curl -sX PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 21600")
curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/instance-id
```

- **Shell access without SSH**: SSM Session Manager needs no open port and no key pair, and access is controlled and logged through IAM.
- **gp3 instead of gp2**: gp3 gives 3,000 IOPS and 125 MiB/s at any size, configurable up to 80,000 IOPS and 2,000 MiB/s, and costs less per GB. gp2's performance depends on size and burst credits. The change is online: `aws ec2 modify-volume --volume-id vol-… --volume-type gp3`.
- **Volumes restored from snapshots are slow at first.** Their blocks are fetched from S3 the first time each one is read, so a freshly restored database volume can be far slower than the original for a while. Read the whole device once (`fio` or `dd`) before putting load on it, or pay for Fast Snapshot Restore.
- **Instance store** disks are fast and free but lose everything when the instance stops.
- **Spot instances** are much cheaper and get a two-minute warning before interruption. Good for stateless workers, CI runners and batch jobs behind an Auto Scaling group with several instance types.
- **Growing a disk** takes two steps: modify the volume, then grow the partition and filesystem inside the OS ([how](/knowledge/linux-server-essentials/#growing-a-disk-on-a-cloud-vm)).

## S3

- **Data model**: buckets hold objects by key; "folders" are just key prefixes. Reads after writes and deletes are strongly consistent in every region.
- **Safe defaults on new buckets**: Block Public Access is on, ACLs are disabled (Object Ownership "bucket owner enforced"), and every new object is encrypted with SSE-S3 (since January 5, 2023). Keep it that way; grant access with bucket policies and IAM.
- **Serve public content through CloudFront** with Origin Access Control instead of making the bucket public.
- **Versioning** protects against overwrites and deletes, but every old version keeps costing money until a lifecycle rule removes it. Also clean up incomplete multipart uploads, which are invisible in `aws s3 ls` and still billed:

```json
{
  "Rules": [
    {
      "ID": "cleanup",
      "Status": "Enabled",
      "Filter": {},
      "NoncurrentVersionExpiration": { "NoncurrentDays": 30 },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 7 }
    }
  ]
}
```

```bash
aws s3api put-bucket-lifecycle-configuration --bucket my-app-bucket --lifecycle-configuration file://lifecycle.json
```

- **Storage classes** have minimum durations and sizes: Standard-IA and One Zone-IA bill at least 30 days and at least 128 KB per object; the Glacier classes have longer minimums (Deep Archive: 180 days) and retrieval fees. Moving millions of small objects to IA can cost more than leaving them in Standard. Intelligent-Tiering is the safe choice when access patterns are unknown.
- **Refuse unencrypted connections** with a bucket policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DenyInsecureTransport",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:*",
      "Resource": ["arn:aws:s3:::my-app-bucket", "arn:aws:s3:::my-app-bucket/*"],
      "Condition": { "Bool": { "aws:SecureTransport": "false" } }
    }
  ]
}
```

```bash
aws s3 sync ./dist s3://my-app-bucket/site/ --delete       # mirror a directory
aws s3 ls s3://my-app-bucket/uploads/ --recursive --summarize --human-readable
aws s3 presign s3://my-app-bucket/reports/2026-11.pdf --expires-in 3600   # temporary download link
```

## Load balancers

| | Application Load Balancer | Network Load Balancer |
|---|---|---|
| Layer | 7 (HTTP, HTTPS, gRPC, WebSocket) | 4 (TCP, UDP, TLS) |
| Routing | By host, path, header, method | By port |
| Client IP | In `X-Forwarded-For` | Preserved for instance targets; for IP targets, enable client IP preservation or proxy protocol v2 |
| IP addresses | Change over time; use the DNS name | One static IP per AZ, Elastic IPs possible |
| Typical use | Web apps and APIs, TLS termination with ACM certificates | Non-HTTP traffic, static IPs for allowlists, very high throughput |

- **Health checks decide who gets traffic.** Point them at a cheap endpoint, never at one that queries the database ([why](/knowledge/networking-fundamentals/#load-balancers-and-firewalls)).
- **Idle timeout** is 60 seconds by default on an ALB. Requests that take longer (exports, long polling) are cut off with a 504 unless you raise it; the backend's keep-alive timeout should be longer than the load balancer's, or you get sporadic 502s.
- **Deregistration delay** is 300 seconds by default: when a target leaves (a deploy, a scale-in), the load balancer waits that long for in-flight requests. Lower it (30 to 60 seconds) for APIs with short requests, or every deployment takes five extra minutes per batch.
- **Access logs** to S3 record every request with its target, status and timings; turn them on before you need them.

## Route 53

- **Public hosted zones** answer the internet; **private hosted zones** answer only inside the VPCs you associate with them.
- **Alias records** point a name, including the zone apex (`example.com`), at an ALB, NLB, CloudFront distribution or S3 website. Unlike a CNAME they work at the apex, and queries to A/AAAA aliases of these AWS resources are free.
- **Routing policies**: simple, weighted (canary and blue/green), latency-based, and failover with health checks.
- **TTL** decides how fast a change takes effect: lower it before a migration ([DNS debugging](/knowledge/dns-debugging-cloudflare/)).

## CloudWatch and CloudTrail

- **EC2's built-in metrics don't include memory or disk usage**, because AWS can't see inside the OS. Install the CloudWatch agent (or node_exporter for Prometheus) to get them.
- **Alarms** fire on a statistic over a period, for a number of datapoints. Decide what missing data means: for "instance down" alarms, treat missing data as breaching; for error counts, as not breaching.
- **Log groups keep everything forever by default** ("Never expire"), and you pay for storage on top of ingestion. Set a retention on every log group, ideally from your infrastructure code:

```bash
aws logs put-retention-policy --log-group-name /app/api --retention-in-days 30
```

- **Logs Insights** queries log groups without exporting them:

```text
fields @timestamp, @message
| filter @message like /ERROR/
| sort @timestamp desc
| limit 50
```

```text
filter @message like /ERROR/
| stats count(*) as errors by bin(5m)
```

- **CloudTrail** answers "who changed this, and when?". Event history keeps 90 days of management events per region for free; a trail to S3 keeps them as long as you want. Look there first when a security group, a role or a DNS record "changed by itself".

## Where the bill surprises you

| Trap | Why it happens | What to do |
|---|---|---|
| NAT gateway | Charged per hour and per GB processed ($0.045/hour plus $0.045/GB in us-east-1) | S3 and DynamoDB gateway endpoints (free); interface endpoints for ECR and other heavy traffic; keep traffic in the same AZ |
| Data across AZs | $0.01/GB in each direction between AZs | Keep chatty services in the same AZ where availability allows; watch replication and cross-AZ load balancer traffic |
| Public IPv4 addresses | $0.005/hour for every public IPv4, in use or idle (about $3.65/month each) | Release unused Elastic IPs; put instances in private subnets behind a load balancer; consider IPv6 |
| Burstable instances | `t3`/`t3a`/`t4g` default to unlimited mode | Monitor CPU credit usage; move steady workloads to `m` or `c` |
| CloudWatch Logs | Ingestion plus storage, and the default retention is forever | Set retention everywhere; don't log at debug level in production |
| EBS leftovers | Unattached volumes and old snapshots keep billing | Delete on termination; lifecycle policies for snapshots (Data Lifecycle Manager) |
| S3 | Old versions, incomplete multipart uploads, small objects in IA | Lifecycle rules as above |
| Data out to the internet | Billed per GB once past the free tier | Serve through CloudFront; compress; cache |

Cost Explorer grouped by service and usage type finds most of these within minutes. Cost Anomaly Detection emails you when spending jumps.

## Going further

- **Multi-account setup and security services**: AWS Organizations, Control Tower, a landing zone with separate log-archive and security accounts; GuardDuty, Security Hub, AWS Config rules.
- **Compute choices**: ECS on Fargate for containers without managing nodes; EKS ([Kubernetes essentials](/knowledge/kubernetes-essentials/#eks-specifics)); Lambda for event-driven work.
- **Saving money on steady usage**: Savings Plans and Reserved Instances, Graviton instances, rightsizing with Compute Optimizer.
- **Infrastructure as code**: everything above belongs in [Terraform](/knowledge/terraform-essentials/) or CDK, not in console clicks.
- **The Well-Architected Framework**, and the Solutions Architect Associate, SysOps Administrator and DevOps Engineer Professional certifications as structured paths.
