---
title: "Networking căn bản cho server: từ CIDR tới debug theo từng tầng"
summary: Phần mạng phải nắm để làm việc với server. CIDR và chia subnet, định tuyến, NAT, trạng thái TCP và cạn cổng, sự cố MTU, bản ghi DNS và lỗi TLS, load balancer và firewall, và thứ tự debug theo từng tầng khi A không nói chuyện được với B.
---

Dành cho người vận hành server hoặc tài nguyên cloud; bài bắt đầu từ địa chỉ IP là gì. Bài này nói về khái niệm. Lệnh để kiểm tra trên máy nằm trong [Linux cho công việc vận hành](/vi/knowledge/linux-server-essentials/#mạng-nhìn-từ-máy-chủ), debug DNS có [bài riêng](/vi/knowledge/dns-debugging-cloudflare/), còn lên kế hoạch mạng trên cloud nằm ở [Thiết kế VPC](/vi/knowledge/vpc-design/).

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
4. Mỗi router trên đường đi làm lại đúng việc này và giảm TTL (bộ đếm số hop có trong mọi gói tin) đi một. `traceroute` và `mtr` dựa vào TTL để từng hop tự lộ diện.

```text
$ ip route
default via 10.0.1.1 dev eth0
10.0.1.0/24 dev eth0 proto kernel scope link src 10.0.1.25
10.8.0.0/16 via 10.0.1.254 dev eth0

$ ip route get 10.8.3.4
10.8.3.4 via 10.0.1.254 dev eth0 src 10.0.1.25 uid 0
    cache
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

- Server thấy địa chỉ của NAT, không thấy địa chỉ của client. Sau proxy hay load balancer, IP thật của client nằm trong `X-Forwarded-For` hoặc PROXY protocol ([đọc an toàn trong nginx](/vi/knowledge/nginx-reverse-proxy/#một-cấu-hình-reverse-proxy-đầy-đủ)).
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

```text
$ ping -c 1 -M do -s 1472 1.1.1.1     # gói 1500 byte
PING 1.1.1.1 (1.1.1.1) 1472(1500) bytes of data.
ping: sendmsg: Message too long
$ ping -c 1 -M do -s 1464 1.1.1.1     # 1492 byte
PING 1.1.1.1 (1.1.1.1) 1464(1492) bytes of data.
1472 bytes from 1.1.1.1: icmp_seq=1 ttl=51 time=85.8 ms
$ tracepath -n 1.1.1.1                # path MTU, từng hop
…
     Resume: pmtu 1492
```

Đó là một đường cáp quang gia đình dùng PPPoE; muốn kiểm đường của bạn, thay `1.1.1.1` bằng máy ở sau tunnel. Lần thử thất bại đầu tiên có thể chỉ hiện `0 received, +1 errors`; khi kernel đã biết path MTU nhỏ hơn từ thông điệp ICMP, nó từ chối ngay tại máy với `Message too long`. Cách sửa, tốt nhất trước: cho ICMP "fragmentation needed" (type 3, code 4) đi qua firewall, hạ MTU trên card tunnel, hoặc kẹp TCP MSS trên router hay VPN gateway (`iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu`).

## DNS và TLS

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

Lỗi TLS gần như luôn là một trong bốn: chứng chỉ hết hạn, tên không khớp, đồng hồ sai, hoặc server không gửi chứng chỉ trung gian (intermediate; trình duyệt thường tự bù, còn curl và phần lớn thư viện thì không, nên "trình duyệt mở được" chẳng chứng minh được bao nhiêu). Cách kiểm từng lỗi nằm trong [Chứng chỉ TLS và secret](/vi/knowledge/tls-certificates-secrets/#các-lệnh-sẽ-dùng).

Mã trạng thái HTTP phía sau proxy, kèm dòng log giải thích chúng, nằm ở [Nginx làm reverse proxy](/vi/knowledge/nginx-reverse-proxy/#khi-có-sự-cố-mã-trạng-thái-và-dòng-log-tương-ứng).

## Load balancer và firewall

- Load balancer **tầng 4** (AWS NLB, TCP proxy) chuyển tiếp TCP hoặc UDP mà không nhìn vào bên trong, và có thể giữ IP của client. Load balancer **tầng 7** (AWS ALB, nginx, Envoy) hiểu HTTP: định tuyến theo host và đường dẫn, kết thúc TLS, và thêm `X-Forwarded-For`, `X-Forwarded-Proto`.
- **Chỉ tin `X-Forwarded-For` từ proxy của mình.** Client có thể tự gửi header đó ([cấu hình nginx](/vi/knowledge/nginx-reverse-proxy/#một-cấu-hình-reverse-proxy-đầy-đủ)).
- **Giữ health check thật nhẹ.** Health check mà truy vấn cả database sẽ loại mọi target ra khỏi vòng phục vụ cùng lúc khi database trục trặc một chút. Chỉ kiểm tiến trình còn sống và phục vụ được; kiểm tra sâu các phụ thuộc để cho monitoring.
- **Firewall stateful** theo dõi kết nối: mở chiều vào cho 443 thì gói trả lời tự đi ra. Netfilter trên Linux với conntrack và security group của AWS hoạt động như vậy. **Firewall stateless** xét từng gói riêng lẻ, nên cần rule cho cả hai chiều, kể cả dải cổng tạm mà gói trả lời dùng. Network ACL của AWS và ACL trên nhiều router hoạt động như vậy.
- Mặc định chặn chiều vào, rồi chỉ mở các cổng cần thiết, từ nguồn hẹp nhất có thể.

## Debug theo từng tầng

Khi A không nói chuyện được với B, đi theo thứ tự này và dừng ở bước đầu tiên thất bại:

1. **Tên.** Từ A, tên có phân giải ra đúng địa chỉ mong đợi không? `dig +short name`, `getent hosts name`.
2. **Route.** `ip route get <IP của B>` trên A: đúng card mạng và gateway chưa? Từ B có route quay về không?
3. **Đường đi.** `mtr -rwc 20 <IP của B>` cho thấy gói tin dừng ở đâu. Một hop hiện `???` trong khi các hop sau vẫn trả lời chỉ là đang giới hạn ICMP, không phải đang bỏ gói.
4. **Cổng.** `nc -zv <B> <cổng>`: mở, bị từ chối hay timeout?
5. **Firewall trên đường đi.** Firewall trên B, security group ở cả hai phía, NACL, firewall on-premises. Trên AWS, [VPC Flow Logs](/vi/knowledge/vpc-design/#endpoint-truy-cập-và-kết-nối-các-mạng) sẽ hiện `REJECT`.
6. **Lắng nghe.** Trên B, `ss -tlnp`: dịch vụ có ở đúng cổng, và bind vào địa chỉ mà A tới được không?
7. **Phía trên TCP.** TLS (`openssl s_client`), HTTP (`curl -v`), rồi tới log của ứng dụng.
8. **Bắt gói ở cả hai đầu.** Chạy `sudo tcpdump -ni any host <phía bên kia> and port <cổng>` trên A và B cùng lúc. Gói rời A mà không bao giờ tới B thì vấn đề nằm ở giữa. `-w capture.pcap` lưu lại để mở bằng Wireshark.

## Đi xa hơn

- **IPv6.** Địa chỉ 128 bit, mỗi subnet một `/64`, không cần NAT. Từ tháng 2/2024 AWS tính phí mọi địa chỉ IPv4 public, nên IPv6 càng đáng học.
- **BGP và anycast.** Cách các mạng quảng bá route cho nhau (chính internet, Direct Connect, VPN định tuyến động), và cách một IP được quảng bá từ nhiều nơi đưa người dùng tới điểm gần nhất, như edge của Cloudflare.
- **Overlay và eBPF.** VXLAN và Geneve mang tầng 2 đi trên tầng 3; các CNI của Kubernetes (Calico, Cilium, AWS VPC CNI) dùng overlay hoặc định tuyến trực tiếp, và Cilium xử lý gói tin ngay trong kernel bằng eBPF.
- **Mạng data center và HPC.** Thiết kế spine-leaf, ECMP, bonding LACP; RDMA, RoCE v2 và InfiniBand cùng Ethernet không mất gói (PFC, ECN) cho cụm máy cần độ trễ thấp.
- **Sách.** *Computer Networking: A Top-Down Approach* của Kurose và Ross cho nền tảng, *TCP/IP Illustrated, Volume 1* để hiểu các giao thức thực sự hoạt động thế nào.
