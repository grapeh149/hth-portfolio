---
title: "Debug DNS: câu trả lời được tìm ra thế nào, các bản ghi hay dùng, nameserver cũ, và lỗi 1000 của Cloudflare"
summary: Một tên miền được phân giải ra sao từ ứng dụng qua resolver tới nameserver có thẩm quyền, các bản ghi DNS hay dùng, những lệnh dig cho biết câu trả lời đến từ tầng nào, một ca thật (thaihuyhoang.me chuyển sang Cloudflare Pages, với một zone sót lại và lỗi 1000), và bảng triệu chứng → nguyên nhân.
---

Dành cho người hay sửa bản ghi DNS hoặc chuyển domain và cần biết vì sao vẫn có người thấy site cũ; cần nắm phần IP cơ bản trong [Networking căn bản cho server](/vi/knowledge/networking-fundamentals/). Mọi output `dig` và `curl` ở đây được chạy lại ngày 2026-11-23 (`dig` của BIND 9.18) với domain thật của site này. Dòng SERVFAIL và DNSSEC trong bảng cuối bài theo tài liệu của `dig` và không được tái hiện.

## Câu trả lời được tìm ra thế nào

```plaintext
 ứng dụng: getaddrinfo("thaihuyhoang.me")
     │  /etc/hosts trước, rồi DNS (thứ tự: /etc/nsswitch.conf)
     ▼
┌──────────────────────┐  cache mọi câu trả lời theo TTL
│ recursive resolver   │  (router nhà, ISP, 1.1.1.1, 8.8.8.8)
└──┬───────┬───────┬───┘
   │1      │2      │3
   ▼       ▼       ▼
 root    TLD .me  nameserver có thẩm quyền
 "hỏi    "hỏi     lina/cody.ns.cloudflare.com:
 .me"    lina,    "A 104.21.65.74, A 172.67.189.40"
         cody"
```

- Server của **TLD** (ở đây là `.me`) giữ phần **uỷ quyền (delegation)**: nameserver nào có thẩm quyền cho domain. Registrar đặt nó. Đây là nguồn sự thật cho câu hỏi "ai trả lời cho domain này".
- **Nameserver có thẩm quyền (authoritative)** giữ các bản ghi thật.
- **Recursive resolver** đi hết đường ở trên thay cho client và **cache** cả phần uỷ quyền lẫn các bản ghi trong suốt TTL của từng thứ. Hai client hỏi hai resolver có thể nhận hai câu trả lời khác nhau trong nhiều giờ, và cả hai resolver đều đang làm đúng.
- **Zone** là tập bản ghi mà một nhà cung cấp giữ cho một domain; **đỉnh zone (apex)** là domain trần (`thaihuyhoang.me`, không có `www`).

## Các bản ghi hay dùng

| Bản ghi | Dùng cho |
|---|---|
| `A` / `AAAA` | Tên sang địa chỉ IPv4 / IPv6 |
| `CNAME` | Tên sang một tên khác. Không được đứng chung tên với bản ghi khác, nên không đặt được ở apex; nhà cung cấp có flattening hoặc alias record cho trường hợp đó |
| `MX` | Mail server của domain; đích phải là một tên có bản ghi `A`/`AAAA`, không phải CNAME và không phải bản ghi được proxy |
| `TXT` | Văn bản tuỳ ý: SPF, DKIM, xác minh domain |
| `NS` | Nameserver có thẩm quyền cho một zone |
| `SOA` | Metadata của zone; trường cuối là thời gian resolver cache câu trả lời "không có tên này" (1800 giây với zone này) |
| `PTR` | Tra ngược, IP sang tên |
| `CAA` | Những CA nào được phép cấp chứng chỉ cho domain |

- **Trước khi chuyển hệ thống, hạ TTL** (ví dụ xuống 300 giây) sớm ít nhất bằng một TTL cũ, để lúc chuyển thì thay đổi có hiệu lực nhanh.
- **`dig` hỏi thẳng DNS server, ứng dụng thì không.** Ứng dụng đi qua `/etc/nsswitch.conf`, thường đọc `/etc/hosts` trước, và vài runtime (JVM chẳng hạn) còn tự cache câu trả lời. Muốn biết ứng dụng sẽ nhận được gì, dùng `getent hosts thaihuyhoang.me`.

## Hỏi thẳng từng tầng

```bash
# 1. Phần uỷ quyền, lấy thẳng từ một server của TLD (không đệ quy, không cache)
dig +norec @a0.nic.me thaihuyhoang.me NS +noall +authority

# 2. Các bản ghi, lấy thẳng từ một nameserver có thẩm quyền
dig +norec @lina.ns.cloudflare.com thaihuyhoang.me A +noall +answer

# 3. Resolver đang cache gì; cột thứ hai là TTL còn lại
dig @1.1.1.1 thaihuyhoang.me A +noall +answer
dig @8.8.8.8 thaihuyhoang.me NS +noall +answer

# 4. Cả đường đi từ root, như trong sơ đồ
dig +trace thaihuyhoang.me A

# 5. DNS qua HTTPS, phòng khi có thứ gì đó trong mạng nội bộ sửa cổng 53
curl -s 'https://dns.google/resolve?name=thaihuyhoang.me&type=A'

# 6. Gửi request tới đúng một IP, bỏ qua DNS
curl -sI --resolve thaihuyhoang.me:443:104.21.65.74 https://thaihuyhoang.me/
```

Output thật:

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

TLD đưa ra phần uỷ quyền với TTL 3600 giây, nhưng 8.8.8.8 đã cache bản ghi `NS` của chính zone, có TTL 21600 giây (6 giờ). Vì vậy một lần đổi nameserver có thể mất hàng giờ mới tới được mọi người, kể cả khi registrar đã cập nhật.

Resolver của ISP thường chỉ trả lời khách hàng của chính nó: từ mạng khác, `dig @123.23.23.23` (VNPT) báo `communications error ... connection refused`.

## Một ca thật: thaihuyhoang.me chuyển sang Cloudflare Pages

Khi site này chuyển sang Cloudflare Pages, resolver công cộng (1.1.1.1, 8.8.8.8) đã đưa domain về Cloudflare, nhưng mạng nhà vẫn đưa nó tới một server cũ trả `502 Bad Gateway`. Chưa hết, Cloudflare còn trả **lỗi 1000: DNS points to prohibited IP**. Đó là hai vấn đề riêng:

1. **Domain tồn tại dưới dạng hai zone ở hai tài khoản Cloudflare**, mỗi zone một cặp nameserver; registrar chỉ đặt một cặp (lina/cody).
2. **Trong zone đang chạy, bản ghi `A` của `@` và `www` trỏ về chính IP của Cloudflare.**

Mỗi vấn đề dạy một điều:

- **`dig NS` qua resolver của chính mình có thể đã cũ.** Router trả về cặp nameserver cũ từ cache. Hỏi thẳng TLD (lệnh 1) mới thấy phần uỷ quyền thật.
- **Zone sót lại vẫn tiếp tục trả lời.** Zone không còn được uỷ quyền vẫn trả lời như thể nó có thẩm quyền, với nameserver của riêng nó và địa chỉ của server cũ. Kiểm lại hôm nay:

```text
$ dig +norec @ullis.ns.cloudflare.com thaihuyhoang.me NS +noall +answer
thaihuyhoang.me.	86400	IN	NS	ullis.ns.cloudflare.com.
thaihuyhoang.me.	86400	IN	NS	yoxall.ns.cloudflare.com.
$ dig +norec @ullis.ns.cloudflare.com thaihuyhoang.me A +noall +answer
thaihuyhoang.me.	300	IN	A	159.198.x.x                # server cũ
```

  Resolver nào từng học được cặp này (TTL 86400, nguyên một ngày) sẽ cứ quay lại hỏi nó, nên khởi động lại router nhà không thay đổi gì. Cách sửa là **xoá zone sót lại**; khi nameserver cũ thôi trả lời cho domain, resolver quay về phần uỷ quyền từ TLD.
- **Lỗi 1000 nghĩa là một bản ghi được proxy đang trỏ về chính Cloudflare.** Rất dễ chép địa chỉ `104.21.x.x` / `172.67.x.x` từ `nslookup` vào một bản ghi `A`. Với Pages, xoá các bản ghi đó và thêm domain ở **Pages → Custom domains**; Cloudflare sẽ tự tạo `CNAME → <project>.pages.dev`.
- **Bản ghi được proxy che địa chỉ origin.** Bật đám mây cam thì nameserver có thẩm quyền trả IP của Cloudflare (zone đang chạy ở trên); tắt đi thì trả IP origin (zone sót lại). Khác biệt đó cho biết ngay zone nào đã trả lời. Chi tiết về proxy ở [Cloudflare cho vận hành](/vi/knowledge/cloudflare-operations/).

## Triệu chứng → nguyên nhân

| Triệu chứng | Nguyên nhân thường gặp | Kiểm |
|---|---|---|
| Một mạng thấy site cũ, các mạng khác thấy site mới | Resolver của mạng đó còn cache bản ghi cũ | `dig @<resolver đó> name +noall +answer`: cột thứ hai là thời gian còn lại; chờ hết hoặc xoá cache resolver đó |
| Sau khi đổi nameserver, vài resolver vẫn dùng nameserver cũ | Zone cũ vẫn trả lời và bản ghi `NS` của nó có TTL dài | `dig +norec @<ns cũ> name NS`; xoá zone cũ |
| `dig` ra đúng, ứng dụng ra sai | `/etc/hosts`, `nsswitch.conf`, hoặc cache bên trong ứng dụng | `getent hosts name`; restart ứng dụng |
| `NXDOMAIN` ngay sau khi tạo bản ghi | Gõ sai, tạo nhầm zone, hoặc câu trả lời "không có tên này" đang bị cache (trường cuối của SOA) | `dig +norec @<ns có thẩm quyền> name` |
| `SERVFAIL` chỉ từ các resolver có kiểm DNSSEC | DNSSEC hỏng, ví dụ bản ghi `DS` ở registrar không còn khớp với zone | `dig +cd name` (tắt kiểm tra) trả lời được trong khi `dig` thường thất bại; `dig +trace` |
| Lỗi 1000 của Cloudflare | Một bản ghi được proxy trỏ về IP của Cloudflare | Trỏ về origin thật, hoặc dùng luồng custom domain của Pages |
| Mất mail sau khi bật proxy | Đích của `MX` là một tên được proxy; Cloudflare chỉ proxy HTTP(S) | Đặt bản ghi của mail host ở chế độ DNS only |

## Đi xa hơn

- **DNSSEC**: bản ghi `DS` và `DNSKEY` nối chuỗi tin cậy từ root như thế nào, và vì sao đổi registrar có thể làm nó hỏng.
- **Negative caching** (RFC 2308) và vì sao câu "không tồn tại" cũng có thể bị cache lâu như câu "có tồn tại".
- **Split-horizon DNS**: trả lời khác nhau bên trong và bên ngoài một mạng, ví dụ private hosted zone của AWS Route 53 ([thiết kế VPC](/vi/knowledge/vpc-design/)).
- **Giám sát DNS**: kiểm phần uỷ quyền và các bản ghi chính từ bên ngoài mạng của mình (probe DNS của blackbox exporter), và cảnh báo khi chính domain sắp hết hạn.
- **`dig` so với `kdig` và `drill`**: các client khác, có sẵn DNS qua TLS và HTTPS.
