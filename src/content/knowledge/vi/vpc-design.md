---
title: "Thiết kế VPC: CIDR, subnet, route table và security group"
summary: Cách lên kế hoạch một VPC không phải dựng lại. Chọn CIDR không bao giờ đụng dải khác, chia subnet theo tầng và availability zone (kèm cidrsubnet của Terraform), route table quyết định subnet public hay private, security group tham chiếu lẫn nhau, endpoint, truy cập máy private không cần SSH, và các lỗi kết nối thường gặp cùng cách sửa.
---

Dành cho người dựng hoặc review mạng trên AWS. Bài giả định bạn đã nắm ký hiệu CIDR, định tuyến và NAT trong [Networking căn bản](/vi/knowledge/networking-fundamentals/). Tên gọi theo AWS; GCP và Azure theo cùng ý tưởng. Phép tính subnet đã được kiểm bằng module `ipaddress` của Python và hàm `cidrsubnet()` của Terraform, các giới hạn đối chiếu với tài liệu AWS VPC (tháng 11/2026).

## VPC là gì

**VPC** (virtual private cloud) là một mạng private trong một region, có dải địa chỉ riêng. Nó được chia thành các subnet, mỗi subnet nằm trong một **availability zone** (AZ), tức một trong các cụm trung tâm dữ liệu tách biệt về vật lý của region. Thứ quyết định subnet là public hay private chỉ là route table của nó.

## Chọn CIDR

Đổi dải địa chỉ của VPC khi đã có tài nguyên bên trong nghĩa là dựng lại, nên quyết định này đáng bỏ ra một giờ suy nghĩ:

- **Không trùng với bất cứ thứ gì có thể phải kết nối tới**: các VPC khác (peering và Transit Gateway từ chối dải trùng nhau), mạng văn phòng, client VPN, mạng on-premises, cloud khác, `172.17.0.0/16` của Docker, và dải pod, service của các cụm Kubernetes.
- **Tránh các giá trị mặc định ai cũng dùng.** `10.0.0.0/16` là gợi ý đầu tiên trong mọi tutorial, và `192.168.x.x` nằm sau mọi router gia đình. Chọn kiểu `10.20.0.0/16` cho production và `10.21.0.0/16` cho staging thì ít trùng hơn nhiều.
- **Chọn rộng.** Địa chỉ private không tốn tiền, còn hết địa chỉ thì rất tốn công. Trên EKS với AWS VPC CNI, mỗi pod lấy một IP của VPC, nên subnet cho container đầy nhanh hơn nhiều so với số server.
- **Ghi lại kế hoạch**, bằng một bảng trong repo hoặc công cụ IPAM, để VPC sau không trùng VPC này. AWS chấp nhận [khối VPC](https://docs.aws.amazon.com/vpc/latest/userguide/vpc-cidr-blocks.html) từ `/16` tới `/28`, và có thể thêm CIDR phụ sau nếu thiếu.

## Subnet: tầng × availability zone

Chia VPC thành các tầng theo nhu cầu ra internet, và lặp lại mỗi tầng ở mọi AZ đang dùng: ít nhất hai, production thì ba. Một phương án cho `10.20.0.0/16` trên ba AZ:

| Subnet | CIDR | Dùng được trên AWS | Đặt gì ở đó |
|---|---|---|---|
| public-a / b / c | `10.20.0.0/24`, `10.20.1.0/24`, `10.20.2.0/24` | 251 mỗi subnet | Load balancer, NAT gateway, bastion nếu còn dùng |
| data-a / b / c | `10.20.16.0/24`, `10.20.17.0/24`, `10.20.18.0/24` | 251 mỗi subnet | RDS, ElastiCache. Không có route ra internet |
| app-a / b / c | `10.20.32.0/19`, `10.20.64.0/19`, `10.20.96.0/19` | 8.187 mỗi subnet | EC2, ECS task, node và pod EKS |
| để dành | `10.20.128.0/17` | | Nửa VPC, để trống cho tầng, AZ hoặc cụm mới |

- Public subnet để nhỏ; chỉ những thứ cần địa chỉ public mới nằm đó.
- Tầng app được nhiều chỗ nhất, vì autoscaling và container phình ra ở đây.
- Mỗi tầng nằm trong một khối thẳng hàng của riêng nó (`10.20.0.0/20` cho public, `10.20.16.0/20` cho data), nên một route hay một rule firewall có thể bao cả tầng, và thêm AZ thứ tư mà không phải đánh lại địa chỉ.
- RDS cần một DB subnet group có subnet ở ít nhất hai AZ, kể cả khi chỉ chạy một instance.

Trong Terraform, `cidrsubnet()` tính ra đúng phương án này, không ai phải gõ địa chỉ bằng tay:

```hcl
locals {
  vpc_cidr = "10.20.0.0/16"
  azs      = ["ap-southeast-1a", "ap-southeast-1b", "ap-southeast-1c"]

  public = [for i, az in local.azs : cidrsubnet(local.vpc_cidr, 8, i)]      # /24: 10.20.0.0, 10.20.1.0, 10.20.2.0
  data   = [for i, az in local.azs : cidrsubnet(local.vpc_cidr, 8, 16 + i)] # /24: 10.20.16.0, 10.20.17.0, 10.20.18.0
  app    = [for i, az in local.azs : cidrsubnet(local.vpc_cidr, 3, 1 + i)]  # /19: 10.20.32.0, 10.20.64.0, 10.20.96.0
}
```

`cidrsubnet(prefix, newbits, netnum)` cộng `newbits` vào độ dài prefix (`/16` + 8 = `/24`) và trả về khối thứ `netnum`.

## Route table

```text
public-rt     (public-a, public-b, public-c)
  10.20.0.0/16   local
  0.0.0.0/0      igw-…      internet gateway

app-rt-a      (app-a; mỗi AZ một bảng)
  10.20.0.0/16   local
  0.0.0.0/0      nat-…      NAT gateway trong public-a
  pl-… (S3)      vpce-…     gateway endpoint cho S3

data-rt       (data-a, data-b, data-c)
  10.20.0.0/16   local      không có gì khác: không có route ra internet
```

- Route `local` bao cả VPC và không xoá được, nên subnet nào cũng tới được mọi subnet khác. Các tầng được tách nhau bằng security group, không phải bằng route.
- Subnet là public vì nó route `0.0.0.0/0` tới internet gateway. Instance trong đó chỉ truy cập được từ internet khi có thêm IP public.
- Đặt một NAT gateway trong mỗi AZ và cho mỗi app subnet trỏ tới NAT gateway cùng AZ. Một NAT gateway duy nhất thì rẻ hơn, nhưng khi AZ của nó gặp sự cố, mọi private subnet mất đường ra, và lưu lượng từ các AZ khác phải trả thêm phí đi qua zone.

## Security group và NACL

Security group là stateful (phản hồi của traffic đã được cho phép tự động đi qua) và gắn vào từng network interface. Rule có thể trỏ tới một security group khác thay vì dải IP, nhờ vậy rule vẫn đúng khi autoscaling thay đổi địa chỉ:

```text
alb-sg   inbound 443    from 0.0.0.0/0
app-sg   inbound 8080   from alb-sg
db-sg    inbound 5432   from app-sg
```

Chỉ load balancer đối mặt với internet, chỉ ứng dụng nói chuyện với database, và không phải sửa gì khi instance thêm bớt. Chiều ra mặc định mở; siết lại ở nơi có dữ liệu nhạy cảm.

Network ACL áp cho cả subnet, là stateless, xét các rule có đánh số theo thứ tự và có rule deny rõ ràng. NACL mặc định cho phép tất cả, và thường như vậy là ổn. Nếu tự viết NACL, nhớ tới gói trả lời: mở dải cổng tạm (1024-65535) ở chiều ngược lại, không thì gói trả lời bị bỏ.

## Endpoint, truy cập và kết nối các mạng

- **Gateway endpoint cho S3 và DynamoDB** miễn phí và giữ lưu lượng đó khỏi NAT gateway, vốn tính tiền theo GB xử lý. Kéo file lớn từ S3 qua NAT là một khoản bất ngờ kinh điển trên hoá đơn. Các dịch vụ khác (ECR, Secrets Manager, SSM...) có interface endpoint, tính tiền theo giờ và theo GB nhưng giữ lưu lượng trong mạng private. ECR cũng cần endpoint S3, vì các layer image nằm trên S3.
- **Truy cập instance private bằng SSM Session Manager** thay cho bastion mở cổng 22: không cần rule chiều vào, không phải phát SSH key, quyền truy cập do IAM kiểm soát, và phiên làm việc có thể ghi log vào CloudWatch hoặc S3. Instance cần SSM agent, một IAM role, và đường tới endpoint của SSM (qua NAT hoặc interface endpoint).
- **Kết nối các mạng.** VPC peering nối hai VPC và không có tính bắc cầu: A–B cộng B–C không cho A–C. Transit Gateway là trung tâm định tuyến giữa nhiều VPC và VPN. Site-to-Site VPN và Direct Connect nối tới mạng on-premises. Tất cả đều cần dải địa chỉ không trùng nhau, vì vậy chọn CIDR phải làm đầu tiên.
- **VPC Flow Logs** ghi lại lưu lượng được chấp nhận và bị từ chối trên từng network interface. Một dòng `REJECT` cho đúng nguồn, đích và cổng đang thử nghĩa là security group hoặc NACL đã bỏ nó (gói tin lạc tới sau khi kết nối đã đóng cũng được ghi là `REJECT`). Một bản ghi theo định dạng mặc định (giá trị minh hoạ, không lấy từ account thật):

```text
2 123456789012 eni-0a1b2c3d 10.20.33.10 10.20.16.25 49152 5432 6 1 60 1795300000 1795300060 REJECT OK
```

Các trường theo thứ tự: version, account, interface, nguồn, đích, cổng nguồn, cổng đích, giao thức (6 = TCP), số gói, số byte, bắt đầu, kết thúc, hành động, trạng thái log.

- **Tên DNS private** (private hosted zone của Route 53) cần bật cả `enableDnsSupport` và `enableDnsHostnames` cho VPC.

## Khi traffic không đi qua

| Triệu chứng | Kiểm theo thứ tự |
|---|---|
| Máy trong subnet private không ra được internet (cài gói, gọi API bị timeout) | Route table của subnet đưa `0.0.0.0/0` tới một NAT gateway; NAT gateway đó nằm trong subnet **public** và có Elastic IP; security group cho phép traffic đi ra; NACL tự viết (nếu có) cho phép cổng phản hồi (1024-65535) |
| Máy trong subnet public không truy cập được từ internet | Có public IP hoặc Elastic IP; subnet đưa `0.0.0.0/0` tới internet gateway; security group mở cổng cho nguồn của bạn; tiến trình lắng nghe trên `0.0.0.0` chứ không phải `127.0.0.1` |
| App kết nối database bị timeout | Security group của database mở cổng **từ security group của app**; tên database phân giải ra IP private khi hỏi từ app (`getent hosts <endpoint>`); Flow Logs có `REJECT` không? |
| Task ECS hoặc node EKS trong subnet không có NAT không kéo được image | Interface endpoint `ecr.api` và `ecr.dkr` có bật private DNS, **cộng** S3 gateway endpoint (các layer của image nằm trong S3), cộng `logs` nếu task gửi log lên CloudWatch; security group của endpoint mở 443 cho task |
| Tên trong private hosted zone của Route 53 không phân giải được | Zone đã được gắn với VPC này, và cả `enableDnsSupport` lẫn `enableDnsHostnames` đều bật |
| Peering hoặc Transit Gateway đã lên nhưng không có gì đi qua | Hai phía đều có route tới CIDR của phía kia (route không tự được thêm), security group cho phép CIDR phía kia, và hai dải không trùng nhau |
| Hoá đơn NAT gateway hoặc `ErrorPortAllocation` tăng vọt | Traffic tới S3 hay DynamoDB đi qua NAT (thêm gateway endpoint), hoặc quá nhiều kết nối tới cùng một đích ([giới hạn của NAT](/vi/knowledge/networking-fundamentals/#nat)) |

Trường hợp khác, đi theo [thứ tự debug từng tầng](/vi/knowledge/networking-fundamentals/#debug-theo-từng-tầng) và xác nhận bằng Flow Logs.

## Đi xa hơn

- **IPv6.** VPC dual-stack cấp cho mỗi subnet một `/64`; subnet private dùng egress-only internet gateway thay cho NAT. Public IPv4 bị tính tiền theo giờ từ tháng 2/2024, nên đáng lên kế hoạch sớm.
- **IPAM.** Amazon VPC IPAM cấp CIDR không trùng nhau cho các account và region và theo dõi mức sử dụng, thay cho bảng tính khi bạn có nhiều VPC.
- **Transit Gateway và Cloud WAN.** Định tuyến kiểu hub-and-spoke giữa nhiều VPC, account và mạng on-premises, với các route table riêng để tách môi trường.
- **PrivateLink.** Công bố một dịch vụ sau Network Load Balancer để VPC khác truy cập qua interface endpoint, không cần peering và không lo trùng dải.
- **Kiểm soát traffic.** AWS Network Firewall, hoặc Gateway Load Balancer với thiết bị của bên thứ ba, để lọc traffic đi ra theo tên miền và kiểm tra tập trung.
