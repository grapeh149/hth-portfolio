---
title: "Các dịch vụ AWS cốt lõi cho DevOps: IAM, EC2 và EBS, S3, load balancer, Route 53, CloudWatch, và các bẫy chi phí"
summary: Những kiến thức AWS dự án nào cũng gặp. Giữ tài khoản an toàn, IAM quyết định cho phép hay từ chối thế nào và cách debug AccessDenied, các chi tiết EC2 và EBS hay gây sự cố, thiết lập mặc định và lifecycle của S3, ALB và NLB, Route 53, CloudWatch và CloudTrail, và những chỗ hoá đơn hay làm bạn bất ngờ.
---

Dành cho kỹ sư dựng hoặc vận hành workload trên AWS; bài giả định bạn nắm [networking căn bản](/vi/knowledge/networking-fundamentals/). Không phần nào trong bài được chạy trên account AWS thật: các dữ kiện và giới hạn được đối chiếu với tài liệu AWS vào tháng 11/2026, các tuỳ chọn CLI đối chiếu với AWS CLI 2.36. Giá là giá on-demand niêm yết và khác nhau theo region. Thiết kế VPC và subnet nằm trong [Thiết kế VPC](/vi/knowledge/vpc-design/), còn RDS trong [PostgreSQL cho vận hành](/vi/knowledge/postgresql-operations/#những-điểm-khác-trên-rds).

## Việc đầu tiên: giữ tài khoản sạch sẽ

- **Cất kỹ root user**: bật MFA, không có access key, chỉ dùng cho vài việc bắt buộc phải dùng root.
- **Con người đăng nhập qua IAM Identity Center** (SSO) và nhận credential ngắn hạn theo từng tài khoản và role. Tránh dùng IAM user với access key dài hạn cho người.
- **Workload dùng role**: instance profile cho EC2, Pod Identity hoặc IRSA trên EKS, task role trên ECS, OIDC cho CI ([ví dụ với GitLab](/vi/knowledge/gitlab-ci-runners/#oidc-thay-cho-key-cloud-lưu-sẵn)).
- **Tách tài khoản theo môi trường** (ít nhất production và non-production) dưới AWS Organizations. Tài khoản là ranh giới cô lập mạnh nhất của AWS; service control policy (SCP) đặt hàng rào cho cả tài khoản.
- **Bật CloudTrail, bật budget**: một organization trail ghi vào S3 để có bản ghi mọi lời gọi API, và cảnh báo AWS Budgets để sai sót lộ ra sau vài ngày chứ không phải trên hoá đơn cuối tháng.

## IAM

### Một request được cho phép hay bị từ chối thế nào

1. Mặc định, mọi thứ đều bị **từ chối**.
2. Một **`Deny` tường minh** trong bất kỳ policy nào áp dụng sẽ thắng tất cả.
3. Nếu không, request cần một **`Allow`** trong identity policy (gắn vào user hoặc role) hoặc trong resource policy (bucket policy, KMS key policy, resource policy của Secrets Manager).
4. Các hàng rào chỉ có thể lấy bớt quyền: SCP và resource control policy từ Organizations, permission boundary, session policy. Chúng không bao giờ cấp thêm quyền.
5. **Giữa hai tài khoản, cả hai phía phải cho phép**: identity policy của bên gọi và policy của tài nguyên (hoặc trust policy của role được assume).

Cùng logic đó dưới dạng sơ đồ (đã giản lược; thứ tự đầy đủ nằm trong mục *Policy evaluation logic* của AWS):

```plaintext
 request (ai, hành động, tài nguyên)
    │
    ▼
 1. Có Deny tường minh trong
    policy nào áp dụng không?  ── có ─► DENY
    │ không
    ▼
 2. Guardrail cho phép không?
    SCP, RCP, permissions
    boundary, session policy   ── không ─► DENY
    │ có
    ▼
 3. Có Allow trong identity
    policy hoặc policy của
    tài nguyên không?          ── không ─► DENY (ngầm định)
    │ có
    ▼
 ALLOW
 Giữa hai account, bước 3 phải qua ở cả hai phía.
```

Role có hai loại policy tách biệt: **trust policy** quyết định ai được assume role, còn **permissions policy** quyết định role được làm gì.

### Một policy tối thiểu quyền

Một ứng dụng đọc file upload từ một prefix S3 và đọc một secret:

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

- **Action trên object và action trên bucket dùng ARN khác nhau**: `s3:GetObject` áp cho `bucket/key` (vì thế có `/*`), còn `s3:ListBucket` áp cho chính bucket. Nhầm hai thứ này là lý do phổ biến nhất khiến policy S3 "không chạy".
- **Secrets Manager thêm sáu ký tự ngẫu nhiên** vào ARN của mọi secret. Khớp chúng bằng `-??????` như AWS khuyến nghị; `-*` sẽ khớp cả một secret khác tên `prod/app/db-old`.
- Bắt đầu từ các action mà ứng dụng thật sự gọi. IAM Access Analyzer sinh được policy từ hoạt động trong CloudTrail và chỉ ra quyền không dùng tới.

### Profile và role trên máy của bạn

`aws configure sso` ghi vào `~/.aws/config` nội dung kiểu như sau:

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

# Một role được assume chồng lên phiên SSO, dùng để deploy
[profile prod-deploy]
role_arn = arn:aws:iam::111122223333:role/deploy
source_profile = prod-admin
region = ap-southeast-1
```

```bash
aws sso login --profile prod-admin
aws sts get-caller-identity --profile prod-deploy   # thực ra mình đang dùng tài khoản và role nào?
```

### Debug AccessDenied

1. **Mình là ai?** `aws sts get-caller-identity`. Rất nhiều vấn đề "quyền" thực ra là nhầm profile, nhầm tài khoản hoặc nhầm region.
2. **Đọc hết thông báo lỗi.** Phần lớn dịch vụ nói rõ lý do: `… is not authorized to perform: s3:GetObject on resource: … because no identity-based policy allows the s3:GetObject action`, hoặc `… with an explicit deny in a service control policy`. Loại policy trong thông báo cho biết phải tìm ở đâu.
3. **Kiểm phía tài nguyên**: bucket policy, KMS key policy (object được mã hoá còn cần `kms:Decrypt` trên key của nó), VPC endpoint policy, và với truy cập chéo tài khoản thì kiểm cả hai tài khoản.
4. **CloudTrail** ghi lại lời gọi bị từ chối kèm đúng action và tài nguyên; IAM policy simulator thử một policy với một action mà không gọi thật.

## EC2 và EBS

- **Tên instance** đọc theo thứ tự họ, thế hệ, thuộc tính và kích thước: `m7g.large` là loại đa dụng (`m`), thế hệ 7, Graviton/ARM (`g`). `c` tối ưu CPU, `r` tối ưu bộ nhớ, `t` là loại burstable.
- **Instance burstable** (`t3`, `t3a`, `t4g`) **mặc định chạy ở chế độ unlimited**: instance bận không chạy chậm lại khi hết CPU credit mà bị tính thêm tiền theo vCPU-giờ. Một con `t3` chạy CPU cao cả tháng có thể đắt hơn instance `c` hoặc `m` cùng cỡ.
- **Bắt buộc IMDSv2.** Dịch vụ metadata ở `169.254.169.254` phát credential của instance role; IMDSv2 yêu cầu session token, chặn được kiểu tấn công SSRF kinh điển để đánh cắp credential đó. Hop limit của response cấp token quyết định container trên mạng bridge có lấy được credential của instance role hay không: bằng 1 thì không, bằng 2 thì có. Lúc launch, giá trị mặc định là 2 với AMI có cờ `ImdsSupport: v2.0`, như Amazon Linux 2023, và là 1 với AMI khác, nên hãy đặt rõ ràng: 1, trừ khi container thật sự cần instance role.

```bash
aws ec2 modify-instance-metadata-options --instance-id i-0123456789abcdef0 \
  --http-tokens required --http-put-response-hop-limit 1
aws ec2 modify-instance-metadata-defaults --http-tokens required   # mặc định cho instance mới trong region này

# Từ bên trong instance
TOKEN=$(curl -sX PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 21600")
curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/instance-id
```

- **Vào shell mà không cần SSH**: SSM Session Manager không cần mở cổng, không cần key pair, quyền truy cập được kiểm soát và ghi log qua IAM.
- **Dùng gp3 thay gp2**: gp3 cho 3.000 IOPS và 125 MiB/s ở mọi kích thước, cấu hình được tới 80.000 IOPS và 2.000 MiB/s, và rẻ hơn mỗi GB. Hiệu năng của gp2 phụ thuộc kích thước và burst credit. Việc chuyển đổi làm được khi đang chạy: `aws ec2 modify-volume --volume-id vol-… --volume-type gp3`.
- **Volume khôi phục từ snapshot chậm lúc đầu.** Các block được lấy từ S3 ở lần đọc đầu tiên, nên volume database vừa restore có thể chậm hơn bản gốc rất nhiều trong một thời gian. Đọc toàn bộ thiết bị một lượt (`fio` hoặc `dd`) trước khi đẩy tải vào, hoặc trả tiền cho Fast Snapshot Restore.
- **Instance store** nhanh và miễn phí nhưng mất sạch dữ liệu khi instance dừng.
- **Spot instance** rẻ hơn nhiều và được báo trước hai phút trước khi bị thu hồi. Hợp với worker stateless, CI runner và batch job, đặt sau một Auto Scaling group dùng nhiều loại instance.
- **Mở rộng ổ đĩa** gồm hai bước: sửa volume, rồi mở rộng partition và filesystem bên trong hệ điều hành ([cách làm](/vi/knowledge/linux-server-essentials/#mở-rộng-ổ-đĩa-trên-vm-cloud)).

## S3

- **Mô hình dữ liệu**: bucket chứa object theo key; "thư mục" chỉ là prefix của key. Đọc sau khi ghi hoặc xoá đều nhất quán mạnh ở mọi region.
- **Mặc định an toàn trên bucket mới**: Block Public Access bật, ACL tắt (Object Ownership "bucket owner enforced"), và mọi object mới được mã hoá bằng SSE-S3 (từ ngày 5/1/2023). Hãy giữ nguyên như vậy; cấp quyền bằng bucket policy và IAM.
- **Phục vụ nội dung công khai qua CloudFront** với Origin Access Control, thay vì mở công khai bucket.
- **Versioning** bảo vệ khỏi ghi đè và xoá nhầm, nhưng mọi phiên bản cũ đều tốn tiền cho tới khi một lifecycle rule xoá chúng. Dọn luôn các multipart upload dở dang, thứ không hiện trong `aws s3 ls` mà vẫn bị tính phí:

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

- **Storage class** có thời gian và kích thước tính phí tối thiểu: Standard-IA và One Zone-IA tính ít nhất 30 ngày và ít nhất 128 KB mỗi object; các lớp Glacier có thời gian tối thiểu dài hơn (Deep Archive: 180 ngày) và phí lấy dữ liệu. Chuyển hàng triệu object nhỏ sang IA có thể tốn hơn để nguyên ở Standard. Intelligent-Tiering là lựa chọn an toàn khi chưa rõ kiểu truy cập.
- **Từ chối kết nối không mã hoá** bằng bucket policy:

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
aws s3 sync ./dist s3://my-app-bucket/site/ --delete       # đồng bộ một thư mục
aws s3 ls s3://my-app-bucket/uploads/ --recursive --summarize --human-readable
aws s3 presign s3://my-app-bucket/reports/2026-11.pdf --expires-in 3600   # link tải tạm thời
```

## Load balancer

| | Application Load Balancer | Network Load Balancer |
|---|---|---|
| Tầng | 7 (HTTP, HTTPS, gRPC, WebSocket) | 4 (TCP, UDP, TLS) |
| Định tuyến | Theo host, đường dẫn, header, method | Theo cổng |
| IP của client | Nằm trong `X-Forwarded-For` | Giữ nguyên với instance target; với IP target thì bật client IP preservation hoặc proxy protocol v2 |
| Địa chỉ IP | Thay đổi theo thời gian; hãy dùng tên DNS | Mỗi AZ một IP tĩnh, gắn được Elastic IP |
| Dùng điển hình | Web app và API, kết thúc TLS với chứng chỉ ACM | Traffic không phải HTTP, IP tĩnh cho allowlist, throughput rất cao |

- **Health check quyết định ai nhận traffic.** Trỏ nó tới một endpoint nhẹ, đừng bao giờ trỏ tới endpoint có truy vấn database ([vì sao](/vi/knowledge/networking-fundamentals/#load-balancer-và-firewall)).
- **Idle timeout** của ALB mặc định là 60 giây. Request chạy lâu hơn (export, long polling) bị cắt với lỗi 504 trừ khi tăng giá trị này; keep-alive timeout của backend nên dài hơn của load balancer, không thì sẽ có lỗi 502 lác đác.
- **Deregistration delay** mặc định 300 giây: khi một target rời đi (deploy, scale-in), load balancer chờ chừng đó thời gian cho các request đang dở. Hạ xuống (30 tới 60 giây) với API có request ngắn, không thì mỗi đợt deploy tốn thêm năm phút cho mỗi lô.
- **Access log** ghi vào S3 mọi request cùng target, status và thời gian; hãy bật trước khi cần tới.

## Route 53

- **Public hosted zone** trả lời cho internet; **private hosted zone** chỉ trả lời bên trong các VPC được gắn với nó.
- **Alias record** trỏ một tên, kể cả đỉnh zone (`example.com`), tới ALB, NLB, CloudFront distribution hay S3 website. Khác với CNAME, alias dùng được ở đỉnh zone, và truy vấn tới alias A/AAAA của các tài nguyên AWS này được miễn phí.
- **Routing policy**: simple, weighted (canary và blue/green), theo độ trễ (latency), và failover kèm health check.
- **TTL** quyết định thay đổi có hiệu lực nhanh hay chậm: hạ nó trước khi chuyển hệ thống ([Debug DNS](/vi/knowledge/dns-debugging-cloudflare/)).

## CloudWatch và CloudTrail

- **Metric có sẵn của EC2 không có bộ nhớ hay dung lượng ổ đĩa**, vì AWS không nhìn được vào bên trong hệ điều hành. Cài CloudWatch agent (hoặc node_exporter cho Prometheus) để có chúng.
- **Alarm** kích hoạt dựa trên một thống kê trong một khoảng thời gian, qua một số điểm dữ liệu. Hãy quyết định thiếu dữ liệu nghĩa là gì: với alarm "instance chết", coi thiếu dữ liệu là vi phạm; với số lỗi, coi là không vi phạm.
- **Log group mặc định giữ mọi thứ mãi mãi** ("Never expire"), và bạn trả tiền lưu trữ bên cạnh tiền ingest. Đặt retention cho mọi log group, tốt nhất là trong code hạ tầng:

```bash
aws logs put-retention-policy --log-group-name /app/api --retention-in-days 30
```

- **Logs Insights** truy vấn log group mà không phải export:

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

- **CloudTrail** trả lời câu "ai đã đổi cái này, lúc nào?". Event history giữ miễn phí 90 ngày management event cho mỗi region; một trail ghi ra S3 giữ được bao lâu tuỳ ý. Hãy xem ở đó đầu tiên khi một security group, role hay bản ghi DNS "tự nhiên bị đổi".

## Những chỗ hoá đơn hay làm bạn bất ngờ

| Bẫy | Vì sao | Nên làm gì |
|---|---|---|
| NAT gateway | Tính theo giờ và theo GB xử lý ($0.045/giờ cộng $0.045/GB ở us-east-1) | Gateway endpoint cho S3 và DynamoDB (miễn phí); interface endpoint cho ECR và các luồng traffic lớn; giữ traffic trong cùng AZ |
| Dữ liệu qua lại giữa các AZ | $0.01/GB mỗi chiều giữa các AZ | Đặt các service trao đổi nhiều với nhau trong cùng AZ khi yêu cầu sẵn sàng cho phép; để ý replication và traffic load balancer chéo AZ |
| Địa chỉ IPv4 public | $0.005/giờ cho mỗi IPv4 public, đang dùng hay để không (khoảng $3.65/tháng mỗi địa chỉ) | Giải phóng Elastic IP không dùng; đặt instance trong private subnet sau load balancer; cân nhắc IPv6 |
| Instance burstable | `t3`/`t3a`/`t4g` mặc định ở chế độ unlimited | Theo dõi mức dùng CPU credit; chuyển workload ổn định sang `m` hoặc `c` |
| CloudWatch Logs | Tiền ingest cộng tiền lưu trữ, và retention mặc định là mãi mãi | Đặt retention ở mọi nơi; không log ở mức debug trên production |
| EBS bỏ quên | Volume không gắn vào đâu và snapshot cũ vẫn bị tính tiền | Xoá cùng lúc với instance; lifecycle policy cho snapshot (Data Lifecycle Manager) |
| S3 | Phiên bản cũ, multipart upload dở dang, object nhỏ trong IA | Lifecycle rule như ở trên |
| Dữ liệu ra internet | Tính theo GB khi vượt free tier | Phục vụ qua CloudFront; nén; cache |

Cost Explorer nhóm theo dịch vụ và usage type sẽ tìm ra phần lớn các khoản này trong vài phút. Cost Anomaly Detection báo cho bạn khi chi tiêu tăng vọt.

## Đi xa hơn

- **Tổ chức nhiều tài khoản và dịch vụ bảo mật**: AWS Organizations, Control Tower, landing zone với các tài khoản riêng cho lưu log và bảo mật; GuardDuty, Security Hub, AWS Config rule.
- **Lựa chọn compute**: ECS trên Fargate để chạy container mà không quản lý node; EKS ([Kubernetes thực chiến](/vi/knowledge/kubernetes-essentials/#những-điểm-riêng-của-eks)); Lambda cho việc chạy theo sự kiện.
- **Tiết kiệm với mức dùng ổn định**: Savings Plans và Reserved Instance, instance Graviton, chọn lại kích thước với Compute Optimizer.
- **Hạ tầng dưới dạng code**: mọi thứ ở trên nên nằm trong [Terraform](/vi/knowledge/terraform-essentials/) hoặc CDK, không phải trong các cú click trên console.
- **Well-Architected Framework**, và các chứng chỉ Solutions Architect Associate, SysOps Administrator, DevOps Engineer Professional làm lộ trình học có cấu trúc.
