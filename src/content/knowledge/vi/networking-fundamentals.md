---
title: "Networking căn bản cho server và cloud: từ CIDR tới thiết kế VPC"
summary: Phần mạng phải nắm để làm việc với server. CIDR và chia subnet, định tuyến, NAT, trạng thái TCP, MTU, lỗi DNS, TLS và HTTP, load balancer và firewall, rồi cách lên kế hoạch VPC và subnet. Cuối bài có thứ tự debug theo từng tầng và phần nâng cao.
---

Bài này nói về khái niệm. Lệnh để kiểm tra trên máy nằm trong [Linux cho công việc vận hành](/vi/knowledge/linux-server-essentials/#mạng-nhìn-từ-máy-chủ), còn DNS có [bài riêng](/vi/knowledge/dns-debugging-cloudflare/). Phần VPC dùng tên gọi của AWS; GCP và Azure theo cùng ý tưởng, chỉ khác tên.

## Các tầng, và công cụ cho từng tầng

Hiếm khi cần tới đủ mô hình OSI. Bốn tầng là đủ cho công việc hằng ngày, và mỗi tầng có công cụ riêng:

| Tầng | Có gì ở đó | Công cụ |
|---|---|---|
| 2, liên kết | Địa chỉ MAC, ARP, switch, VLAN | `ip link`, `ip neigh` |
| 3, mạng | Địa chỉ IP, định tuyến, ICMP | `ip addr`, `ip route`, `ping`, `mtr` |
| 4, giao vận | Cổng TCP và UDP, kết nối | `ss`, `nc`, `tcpdump` |
| 7, ứng dụng | DNS, TLS, HTTP | `dig`, `openssl s_client`, `curl` |

Debug từ dưới lên. Không có route thì mọi thứ phía trên đều không chạy; còn khi kết nối TCP đã mở được thì vấn đề nằm trên tầng 4. Một lưu ý: nhiều mạng chặn ICMP, nên `ping` thất bại chưa chứng minh được máy kia đã chết.

## Địa chỉ IP và CIDR

Một địa chỉ IPv4 dài 32 bit. Trong `10.0.1.0/24`, `/24` nghĩa là 24 bit đầu là phần mạng, 8 bit còn lại đánh số host: 2⁸ = 256 địa chỉ. Prefix giảm đi 1 thì khối lớn gấp đôi.

| Prefix | Netmask | Số địa chỉ | Hay gặp ở đâu |
|---|---|---|---|
| `/32` | 255.255.255.255 | 1 | Một host trong rule firewall hoặc route |
| `/28` | 255.255.255.240 | 16 | Subnet nhỏ nhất AWS cho phép |
| `/24` | 255.255.255.0 | 256 | Mạng LAN cổ điển, public subnet nhỏ |
| `/22` | 255.255.252.0 | 1.024 | |
| `/20` | 255.255.240.0 | 4.096 | Các subnet của default VPC trên AWS |
| `/19` | 255.255.224.0 | 8.192 | Private subnet cho workload container |
| `/16` | 255.255.0.0 | 65.536 | Cả một VPC (khối lớn nhất AWS cho phép) |
| `/0` | 0.0.0.0 | tất cả | Default route; "mọi nơi" trong rule firewall |

Không phải địa chỉ nào cũng dùng được. Trong mạng cổ điển, địa chỉ đầu (network) và cuối (broadcast) đã bị chiếm, nên một `/24` có 254 host. AWS [giữ lại năm địa chỉ mỗi subnet](https://docs.aws.amazon.com/vpc/latest/userguide/subnet-sizing.html), gồm bốn địa chỉ đầu và địa chỉ cuối, nên một `/24` còn 251 và một `/28` chỉ còn 11.

### Đọc một khối CIDR

Một khối luôn bắt đầu ở bội số của chính kích thước nó. `/22` là 1.024 địa chỉ, bằng bốn lần 256, nên nó trải qua bốn giá trị của octet thứ ba, bắt đầu từ một bội số của 4. Vì vậy `10.0.12.0/22` chạy từ `10.0.12.0` tới `10.0.15.255`, còn `10.0.13.0/22` không phải một network hợp lệ.

Không cần tính nhẩm; server nào cũng gần như có sẵn Python:

```bash
python3 -c 'import ipaddress as i; n = i.ip_network("10.0.12.0/22"); print(n.network_address, n.broadcast_address, n.num_addresses, n.netmask)'
# 10.0.12.0 10.0.15.255 1024 255.255.252.0
python3 -c 'import ipaddress as i; print(i.ip_address("10.0.14.7") in i.ip_network("10.0.12.0/22"))'
# True
python3 -c 'import ipaddress as i; print(i.ip_network("10.20.0.0/16").overlaps(i.ip_network("172.17.0.0/16")))'
# False
```

`ip_network("10.0.13.0/22")` báo lỗi "has host bits set", nên đây cũng là cách nhanh để bắt lỗi gõ sai trong bảng chia subnet.

### Các dải địa chỉ nên nhớ

| Dải | Là gì |
|---|---|
| `10.0.0.0/8` | Private (RFC 1918). Rộng nhất, thường được chọn cho VPC |
| `172.16.0.0/12` | Private: từ `172.16.0.0` tới `172.31.255.255`. Bridge mặc định của Docker (`172.17.0.0/16`) và default VPC của AWS (`172.31.0.0/16`) nằm ở đây |
| `192.168.0.0/16` | Private. Router ở nhà và văn phòng hay dùng, nên người dùng VPN làm việc từ nhà dễ bị trùng |
| `100.64.0.0/10` | Dải dùng chung cho carrier-grade NAT của nhà mạng (RFC 6598), một số VPN cũng dùng |
| `127.0.0.0/8` | Loopback: chỉ trong chính máy này |
| `169.254.0.0/16` | Link-local. Metadata của instance trên cloud trả lời ở `169.254.169.254` |

Docker lấy một dải địa chỉ cho mỗi network nó tạo: `172.17.0.0/16` cho bridge mặc định, rồi `172.18.0.0/16`, `172.19.0.0/16` và cứ thế cho mỗi project Compose. Nếu VPC, VPN hay mạng văn phòng dùng các dải đó, máy chạy Docker sẽ mất route tới chúng. Hãy chuyển Docker sang dải khác trong `/etc/docker/daemon.json`; các network đã có thì giữ dải cũ cho tới khi được tạo lại:

```json
{
  "bip": "10.200.0.1/24",
  "default-address-pools": [{ "base": "10.201.0.0/16", "size": 24 }]
}
```

## Gói tin tìm đường như thế nào

Khi một máy gửi gói tin tới một địa chỉ IP:

1. Nó tìm route cụ thể nhất khớp với đích (longest prefix match).
2. Nếu route đó cho biết đích nằm trong subnet nối trực tiếp, máy hỏi địa chỉ MAC của đích bằng ARP rồi gửi thẳng tới đó.
3. Nếu không, máy gửi gói tin tới gateway ghi trong route. Nó dùng ARP để tìm MAC của gateway, còn IP đích trong gói tin vẫn giữ nguyên.
4. Mỗi router trên đường đi làm lại đúng việc này và giảm TTL đi một. `traceroute` và `mtr` dựa vào TTL để từng hop tự lộ diện.

```text
$ ip route
default via 10.0.1.1 dev eth0
10.0.1.0/24 dev eth0 proto kernel scope link src 10.0.1.25
10.8.0.0/16 via 10.0.1.254 dev eth0

$ ip route get 10.8.3.4
10.8.3.4 via 10.0.1.254 dev eth0 src 10.0.1.25
```

`10.8.3.4` khớp cả `10.8.0.0/16` lẫn default route (`0.0.0.0/0`). `/16` cụ thể hơn nên được chọn. `ip neigh` cho xem bảng ARP, tức các cặp IP và MAC mà máy đã biết.

Những lỗi đứng sau phần lớn sự cố định tuyến:

- **Gói trả lời cũng cần route.** Định tuyến xét riêng từng chiều. Request có thể tới nơi bình thường trong khi gói trả lời đi ra qua card mạng hoặc gateway khác, và firewall stateful ở đó bỏ nó vì chưa từng thấy request. Kiểu định tuyến bất đối xứng này hay gặp ở máy có hai card mạng hoặc đứng sau VPN.
- **Sai netmask.** Đặt `/16` thay vì `/24`, máy tưởng địa chỉ ở xa là trong mạng nội bộ, gửi ARP mà không ai trả lời, và không bao giờ dùng tới gateway.
- **VPN đẩy xuống một route trùm lên mạng của mình.** Mọi gói tin tới dải đó giờ đi vào tunnel. Xem lại `ip route` sau khi kết nối VPN.

## NAT

- **Source NAT (masquerade)** cho nhiều máy private dùng chung một IP public để đi ra ngoài. Thiết bị NAT đổi địa chỉ và cổng nguồn, ghi nhớ cặp ánh xạ (connection tracking), và chuyển gói trả lời về đúng máy. Bên ngoài không mở được kết nối đi vào qua nó. Trên cloud, đó là NAT gateway cho private subnet.
- **Destination NAT (port forwarding)** chuyển lưu lượng tới một IP và cổng public vào một IP và cổng private. Load balancer và `docker run -p` hoạt động theo cách này.

NAT thay đổi những gì:

- Server thấy địa chỉ của NAT, không thấy địa chỉ của client. Sau proxy hay load balancer, IP thật của client nằm trong `X-Forwarded-For` hoặc PROXY protocol.
- Mọi người sau cùng một NAT dùng chung một IP, nên giới hạn request theo IP có thể chặn cả một văn phòng cùng lúc.
- Mỗi NAT chỉ có số cổng giới hạn cho mỗi đích. [NAT gateway của AWS](https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-basics.html) xử lý tối đa 55.000 kết nối đồng thời tới mỗi đích duy nhất trên mỗi địa chỉ IPv4; vượt quá thì kết nối mới thất bại và metric `ErrorPortAllocation` tăng lên.
- Linux giữ một bảng các kết nối đang theo dõi. Trên máy NAT, máy chạy Docker hay node Kubernetes bận rộn, bảng này có thể đầy và kernel ghi `nf_conntrack: table full, dropping packet`. So `/proc/sys/net/netfilter/nf_conntrack_count` với `nf_conntrack_max`.

## TCP và UDP

Kết nối TCP bắt đầu bằng bắt tay ba bước. Trong `tcpdump`, các cờ hiện ra là `[S]` (SYN), `[S.]` (SYN-ACK) và `[.]` (ACK); `[R]` là reset, `[F]` là FIN.

```text
client → server   SYN       "tôi muốn kết nối"
server → client   SYN-ACK   "OK"
client → server   ACK       kết nối được thiết lập
```

Những gì thấy trên đường truyền cho biết nên tìm ở đâu:

- SYN đi ra mà không có gì quay về: có thứ gì đó bỏ gói tin (firewall, security group, định tuyến). Client báo **timeout**.
- SYN bị trả lời bằng RST: tới được máy nhưng không có gì lắng nghe ở cổng đó. Client báo **connection refused**.
- Bắt tay xong rồi mọi thứ treo: tìm ở tầng cao hơn, tức TLS, ứng dụng, hoặc MTU (phần dưới).

### Trạng thái kết nối

`ss -tan` cho xem trạng thái của mọi kết nối TCP:

```bash
ss -tan | awk 'NR>1 {print $1}' | sort | uniq -c | sort -rn   # số kết nối theo từng trạng thái
ss -tan state close-wait                                       # kết nối nào đang ở CLOSE-WAIT
cat /proc/sys/net/ipv4/ip_local_port_range                     # dải cổng tạm, mặc định 32768 60999
```

| Trạng thái (theo cách `ss` in ra) | Ý nghĩa |
|---|---|
| `LISTEN` | Socket của server đang chờ kết nối |
| `ESTAB` | Kết nối đang mở |
| `TIME-WAIT` | Bên đóng kết nối trước giữ trạng thái này 60 giây. Hàng nghìn cái trên proxy hay client bận rộn là bình thường |
| `CLOSE-WAIT` | Bên kia đã đóng, nhưng ứng dụng phía mình chưa bao giờ đóng socket. Nếu chúng dồn lên, ứng dụng đang rò rỉ kết nối, và không tham số kernel nào sửa được |
| `SYN-SENT` | Đang chờ trả lời cho SYN. Kẹt ở đây nghĩa là gói tin đang bị bỏ |
| `SYN-RECV` | Kết nối mở dở trên server. Quá nhiều: bị SYN flood, hoặc ứng dụng nhận kết nối không kịp |

Mỗi kết nối đi ra tới cùng một IP và cổng đích cần một cổng nguồn riêng, và mặc định có khoảng 28.000 cổng. Ứng dụng mở kết nối mới cho mỗi request, không keep-alive hay connection pool, có thể dùng hết và gặp lỗi `Cannot assign requested address`. Thêm connection pool trước; nới rộng `ip_local_port_range` là việc thứ hai.

UDP không bắt tay và không có kết nối. Cổng UDP đóng cùng lắm trả về ICMP "port unreachable", nhiều khi chẳng trả gì, nên kiểm cổng UDP bằng `nc -zu` cho biết rất ít. DNS dùng UDP 53 và chuyển sang TCP 53 khi câu trả lời lớn, nên firewall phải mở cả hai.

### Các cổng nên nhớ

| Cổng | Dịch vụ |
|---|---|
| 22/tcp | SSH |
| 53/udp, 53/tcp | DNS |
| 80/tcp, 443/tcp | HTTP, HTTPS (443/udp là HTTP/3) |
| 123/udp | NTP |
| 25, 465, 587/tcp | SMTP (nhiều cloud chặn cổng 25 chiều ra theo mặc định) |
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

## MTU: request nhỏ thì chạy, request lớn thì treo

MTU là kích thước gói tin lớn nhất mà một đường truyền mang được. Ethernet dùng 1500 byte; trừ 40 byte header IP và TCP, còn 1460 byte dữ liệu mỗi gói (MSS). Mỗi tunnel lại thêm header của riêng nó, nên đường đi qua VPN, VXLAN hay đường PPPoE có MTU nhỏ hơn: PPPoE còn 1492, WireGuard mặc định 1420. Bên trong VPC của AWS, instance dùng 9001 (jumbo frame), nhưng [lưu lượng qua internet gateway hoặc VPN](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/network_mtu.html) bị giới hạn ở 1500.

Khi gói tin quá lớn, router không chuyển tiếp được sẽ gửi lại ICMP "fragmentation needed", và bên gửi chuyển sang gói nhỏ hơn (path MTU discovery). Nếu firewall chặn toàn bộ ICMP, thông báo đó không bao giờ tới. Triệu chứng rất đặc trưng: ping được, SSH đăng nhập được, API nhỏ gọi được, nhưng `git clone`, tải file, response lớn hay TLS handshake có chuỗi chứng chỉ dài thì treo.

Kiểm đường đi bằng gói tin không được phép phân mảnh. `-s` là phần dữ liệu; header IP và ICMP thêm 28 byte:

```bash
ping -c 3 -M do -s 1472 10.0.2.15     # gói 1500 byte
ping -c 3 -M do -s 1464 10.0.2.15     # 1492 byte, mức một đường PPPoE mang được
tracepath -n 10.0.2.15                # path MTU (pmtu) qua từng hop
```

Trên đường cáp quang gia đình dùng PPPoE, `-s 1472` thất bại còn `-s 1464` đi qua. Cách sửa, tốt nhất trước: cho ICMP "fragmentation needed" (type 3, code 4) đi qua firewall, hạ MTU trên card tunnel, hoặc kẹp TCP MSS trên router hay VPN gateway (`iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu`).

## DNS, TLS và mã trạng thái HTTP

Các bản ghi DNS hay dùng:

| Bản ghi | Dùng cho |
|---|---|
| `A` / `AAAA` | Tên sang địa chỉ IPv4 / IPv6 |
| `CNAME` | Tên sang một tên khác. Không được đứng chung tên với bản ghi khác, nên không đặt được ở đỉnh zone (`example.com`); nhà cung cấp có flattening hoặc alias record cho trường hợp đó |
| `MX` | Mail server của domain |
| `TXT` | Văn bản tuỳ ý: SPF, DKIM, xác minh domain |
| `NS` | Nameserver có thẩm quyền cho một zone |
| `PTR` | Tra ngược, IP sang tên |
| `CAA` | Những CA nào được phép cấp chứng chỉ cho domain |

Trước khi chuyển hệ thống, hạ TTL (ví dụ xuống 300 giây) sớm ít nhất bằng một TTL cũ, để lúc chuyển thì thay đổi có hiệu lực nhanh. Và nhớ rằng `dig` hỏi thẳng DNS server, còn ứng dụng đi qua `/etc/nsswitch.conf`, thường đọc `/etc/hosts` trước. Muốn biết ứng dụng sẽ nhận được gì, dùng `getent hosts name`.

Với TLS, kiểm cái server thực sự trả về:

```bash
# Chứng chỉ nào, ai cấp, khi nào hết hạn
openssl s_client -connect example.com:443 -servername example.com </dev/null 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
curl -svI https://example.com 2>&1 | grep -iE 'subject|issuer|expire'
```

`-servername` gửi SNI, tức tên site mình muốn. Thiếu nó, server chứa nhiều site có thể đưa chứng chỉ mặc định. Các lỗi hay gặp: chứng chỉ hết hạn, tên không khớp, đồng hồ server sai, và thiếu chứng chỉ trung gian (intermediate). Lỗi cuối khá khó thấy: trình duyệt thường tự bù chứng chỉ trung gian còn thiếu, còn curl, Java và phần lớn thư viện thì không, nên "trình duyệt mở được" chẳng chứng minh được bao nhiêu.

Mã trạng thái HTTP, khi nhìn từ phía sau nginx hay load balancer:

| Mã | Thường có nghĩa là |
|---|---|
| 301, 302, 307, 308 | Chuyển hướng. Vòng lặp chuyển hướng hay do TLS kết thúc ở load balancer trong khi ứng dụng bỏ qua `X-Forwarded-Proto` và cứ chuyển sang HTTPS |
| 401 / 403 | Chưa xác thực / đã xác thực nhưng không được phép, hoặc bị WAF hay rule IP chặn |
| 404 | Sai đường dẫn, hoặc request tới nhầm virtual host |
| 429 | Bị giới hạn tốc độ |
| 499 | Riêng nginx: client đóng kết nối trước khi có response, thường vì timeout của client ngắn hơn thời gian xử lý |
| 500 | Ứng dụng lỗi. Đọc log của nó |
| 502 | Proxy không nhận được response hợp lệ từ upstream: ứng dụng chết, từ chối kết nối, hoặc crash giữa chừng |
| 503 | Không còn upstream khoẻ, quá tải, hoặc đang bảo trì |
| 504 | Upstream không trả lời kịp trong timeout của proxy: ứng dụng hay database chậm, hoặc timeout ngắn hơn thời gian xử lý |

## Load balancer và firewall

- Load balancer **tầng 4** (AWS NLB, TCP proxy) chuyển tiếp TCP hoặc UDP mà không nhìn vào bên trong, và có thể giữ IP của client. Load balancer **tầng 7** (AWS ALB, nginx, Envoy) hiểu HTTP: định tuyến theo host và đường dẫn, kết thúc TLS, và thêm `X-Forwarded-For`, `X-Forwarded-Proto`.
- **Chỉ tin `X-Forwarded-For` từ proxy của mình.** Client có thể tự gửi header đó. Trong nginx, `set_real_ip_from` liệt kê các proxy tin cậy và `real_ip_header X-Forwarded-For` đọc IP client từ chúng.
- **Giữ health check thật nhẹ.** Health check mà truy vấn cả database sẽ loại mọi target ra khỏi vòng phục vụ cùng lúc khi database trục trặc một chút. Chỉ kiểm tiến trình còn sống và phục vụ được; kiểm tra sâu các phụ thuộc để cho monitoring.
- **Firewall stateful** theo dõi kết nối: mở chiều vào cho 443 thì gói trả lời tự đi ra. Netfilter trên Linux với conntrack và security group của AWS hoạt động như vậy. **Firewall stateless** xét từng gói riêng lẻ, nên cần rule cho cả hai chiều, kể cả dải cổng tạm mà gói trả lời dùng. Network ACL của AWS và ACL trên nhiều router hoạt động như vậy.
- Mặc định chặn chiều vào, rồi chỉ mở các cổng cần thiết, từ nguồn hẹp nhất có thể.

## Thiết kế VPC

VPC là một mạng private trong một region, có dải địa chỉ riêng. Nó được chia thành các subnet, mỗi subnet nằm trong một availability zone (AZ). Thứ quyết định subnet là public hay private chỉ là route table của nó.

### Chọn CIDR

Đổi dải địa chỉ của VPC khi đã có tài nguyên bên trong nghĩa là dựng lại, nên quyết định này đáng bỏ ra một giờ suy nghĩ:

- **Không trùng với bất cứ thứ gì có thể phải kết nối tới**: các VPC khác (peering và Transit Gateway từ chối dải trùng nhau), mạng văn phòng, client VPN, mạng on-premises, cloud khác, `172.17.0.0/16` của Docker, và dải pod, service của các cụm Kubernetes.
- **Tránh các giá trị mặc định ai cũng dùng.** `10.0.0.0/16` là gợi ý đầu tiên trong mọi tutorial, và `192.168.x.x` nằm sau mọi router gia đình. Chọn kiểu `10.20.0.0/16` cho production và `10.21.0.0/16` cho staging thì ít trùng hơn nhiều.
- **Chọn rộng.** Địa chỉ private không tốn tiền, còn hết địa chỉ thì rất tốn công. Trên EKS với AWS VPC CNI, mỗi pod lấy một IP của VPC, nên subnet cho container đầy nhanh hơn nhiều so với số server.
- **Ghi lại kế hoạch**, bằng một bảng trong repo hoặc công cụ IPAM, để VPC sau không trùng VPC này. AWS chấp nhận [khối VPC](https://docs.aws.amazon.com/vpc/latest/userguide/vpc-cidr-blocks.html) từ `/16` tới `/28`, và có thể thêm CIDR phụ sau nếu thiếu.

### Subnet: tầng × availability zone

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

### Route table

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

### Security group và NACL

Security group là stateful và gắn vào từng network interface. Rule có thể trỏ tới một security group khác thay vì dải IP, nhờ vậy rule vẫn đúng khi autoscaling thay đổi địa chỉ:

```text
alb-sg   inbound 443    from 0.0.0.0/0
app-sg   inbound 8080   from alb-sg
db-sg    inbound 5432   from app-sg
```

Chỉ load balancer đối mặt với internet, chỉ ứng dụng nói chuyện với database, và không phải sửa gì khi instance thêm bớt. Chiều ra mặc định mở; siết lại ở nơi có dữ liệu nhạy cảm.

Network ACL áp cho cả subnet, là stateless, xét các rule có đánh số theo thứ tự và có rule deny rõ ràng. NACL mặc định cho phép tất cả, và thường như vậy là ổn. Nếu tự viết NACL, nhớ tới gói trả lời: mở dải cổng tạm (1024-65535) ở chiều ngược lại, không thì gói trả lời bị bỏ.

### Endpoint, truy cập và kết nối các mạng

- **Gateway endpoint cho S3 và DynamoDB** miễn phí và giữ lưu lượng đó khỏi NAT gateway, vốn tính tiền theo GB xử lý. Kéo file lớn từ S3 qua NAT là một khoản bất ngờ kinh điển trên hoá đơn. Các dịch vụ khác (ECR, Secrets Manager, SSM...) có interface endpoint, tính tiền theo giờ và theo GB nhưng giữ lưu lượng trong mạng private. ECR cũng cần endpoint S3, vì các layer image nằm trên S3.
- **Truy cập instance private bằng SSM Session Manager** thay cho bastion mở cổng 22: không cần rule chiều vào, không phải phát SSH key, quyền truy cập do IAM kiểm soát, và phiên làm việc có thể ghi log vào CloudWatch hoặc S3. Instance cần SSM agent, một IAM role, và đường tới endpoint của SSM (qua NAT hoặc interface endpoint).
- **Kết nối các mạng.** VPC peering nối hai VPC và không có tính bắc cầu: A–B cộng B–C không cho A–C. Transit Gateway là trung tâm định tuyến giữa nhiều VPC và VPN. Site-to-Site VPN và Direct Connect nối tới mạng on-premises. Tất cả đều cần dải địa chỉ không trùng nhau, vì vậy chọn CIDR phải làm đầu tiên.
- **VPC Flow Logs** ghi lại lưu lượng được chấp nhận và bị từ chối trên từng network interface. Một dòng `REJECT` cho đúng nguồn, đích và cổng đang thử nghĩa là security group hoặc NACL đã bỏ nó:

```text
2 123456789012 eni-0a1b2c3d 10.20.33.10 10.20.16.25 49152 5432 6 1 60 1795300000 1795300060 REJECT OK
```

Các trường theo thứ tự: version, account, interface, nguồn, đích, cổng nguồn, cổng đích, giao thức (6 = TCP), số gói, số byte, bắt đầu, kết thúc, hành động, trạng thái log.

- **Tên DNS private** (private hosted zone của Route 53) cần bật cả `enableDnsSupport` và `enableDnsHostnames` cho VPC.

## Debug theo từng tầng

Khi A không nói chuyện được với B, đi theo thứ tự này và dừng ở bước đầu tiên thất bại:

1. **Tên.** Từ A, tên có phân giải ra đúng địa chỉ mong đợi không? `dig +short name`, `getent hosts name`.
2. **Route.** `ip route get <IP của B>` trên A: đúng card mạng và gateway chưa? Từ B có route quay về không?
3. **Đường đi.** `mtr -rwc 20 <IP của B>` cho thấy gói tin dừng ở đâu. Một hop hiện `???` trong khi các hop sau vẫn trả lời chỉ là đang giới hạn ICMP, không phải đang bỏ gói.
4. **Cổng.** `nc -zv <B> <cổng>`: mở, bị từ chối hay timeout?
5. **Firewall trên đường đi.** Firewall trên B, security group ở cả hai phía, NACL, firewall on-premises. Flow Logs sẽ hiện `REJECT`.
6. **Lắng nghe.** Trên B, `ss -tlnp`: dịch vụ có ở đúng cổng, và bind vào địa chỉ mà A tới được không?
7. **Phía trên TCP.** TLS (`openssl s_client`), HTTP (`curl -v`), rồi tới log của ứng dụng.
8. **Bắt gói ở cả hai đầu.** Chạy `sudo tcpdump -ni any host <phía bên kia> and port <cổng>` trên A và B cùng lúc. Gói rời A mà không bao giờ tới B thì vấn đề nằm ở giữa. `-w capture.pcap` lưu lại để mở bằng Wireshark.

## Đi xa hơn

- **IPv6.** Địa chỉ 128 bit, mỗi subnet một `/64`, không cần NAT, VPC dual-stack. Từ tháng 2/2024 AWS tính phí mọi địa chỉ IPv4 public, nên IPv6 càng đáng học.
- **BGP.** Cách các mạng quảng bá route cho nhau: chính internet, AWS Direct Connect, và Site-to-Site VPN với định tuyến động.
- **Mạng overlay.** VXLAN và Geneve mang tầng 2 đi trên tầng 3. Các CNI của Kubernetes (Calico, Cilium, AWS VPC CNI) dùng overlay hoặc định tuyến trực tiếp để cấp IP cho mọi pod.
- **eBPF và XDP.** Xử lý gói tin ngay trong kernel; Cilium dùng nó cho networking, load balancing và network policy.
- **Anycast và CDN.** Một IP được quảng bá từ nhiều nơi để người dùng tới điểm gần nhất. Edge của Cloudflare hoạt động như vậy.
- **QUIC và HTTP/3.** HTTP chạy trên UDP 443, có sẵn TLS bên trong.
- **Mạng data center.** Thiết kế spine-leaf, ECMP, bonding LACP, VLAN trunk.
- **Mạng cho HPC.** RDMA, RoCE v2 và InfiniBand, cùng Ethernet không mất gói (PFC, ECN) cho cụm máy cần độ trễ thấp.
- **Sách.** *Computer Networking: A Top-Down Approach* của Kurose và Ross cho nền tảng, *TCP/IP Illustrated, Volume 1* để hiểu các giao thức thực sự hoạt động thế nào.
