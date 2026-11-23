---
title: "Cloudflare cho vận hành: proxy, chế độ SSL, cache, lỗi 52x, IP thật của client, và khoá chặt origin"
summary: Điều gì thay đổi khi một bản ghi DNS được proxy, nên dùng chế độ SSL/TLS nào và vì sao Flexible gây vòng lặp chuyển hướng, Cloudflare quyết định cache cái gì, ý nghĩa của từng lỗi 52x và nên tìm ở đâu, lấy IP thật của người dùng ở origin, và ngăn kẻ tấn công đi vòng qua Cloudflare bằng firewall, authenticated origin pull hoặc Tunnel.
---

Dành cho người chạy site hay API phía sau proxy của Cloudflare; cần biết DNS và TLS cơ bản ([Debug DNS](/vi/knowledge/dns-debugging-cloudflare/), [Chứng chỉ TLS](/vi/knowledge/tls-certificates-secrets/)). Các giới hạn và hành vi được đối chiếu lại với tài liệu Cloudflare ngày 2026-11-23; header response lấy từ chính site này, vốn chạy sau Cloudflare, và cấu hình Tunnel được kiểm bằng `cloudflared` 2026.11.1. Deploy lên Pages nằm ở [Deploy lên Cloudflare Pages bằng GitHub Actions](/vi/knowledge/cloudflare-pages-github-actions/).

## "Proxied" thay đổi những gì

Bản ghi DNS có đám mây cam (**proxied**) hành xử rất khác bản ghi đám mây xám (**DNS only**): câu trả lời DNS là **địa chỉ IP của Cloudflare**, và mỗi request đi qua hai kết nối tách biệt.

```plaintext
 người dùng
   │ kết nối 1: TLS với chứng chỉ edge của Cloudflare
   ▼
┌───────────────────────────────┐  cache, WAF, rate limit,
│ edge Cloudflare (PoP gần nhất)│  Access; thêm cf-ray
└───────────────┬───────────────┘
                │ kết nối 2: do chế độ SSL/TLS quyết định
                │ (Flexible = HTTP trần); lỗi ở đây = 52x
                ▼
┌───────────────────────────────┐  thấy IP của Cloudflare;
│ origin: nginx, app, Tunnel    │  IP người dùng nằm trong
└───────────────────────────────┘  CF-Connecting-IP
```

- **PoP** (point of presence) là một data center của Cloudflare; người dùng tới PoP gần nhất.
- Chỉ HTTP và HTTPS trên một số cổng được proxy: 80, 8080, 8880, 2052, 2082, 2086, 2095 cho HTTP và 443, 2053, 2083, 2087, 2096, 8443 cho HTTPS. Mặc định chỉ cổng 80, 443 và 8080 được cache. **SSH, database, mail (đích của MX) và các giao thức khác phải để DNS only**, nếu không sẽ không kết nối được.
- IP của origin chỉ được giấu chừng nào không có gì khác làm lộ nó: một bản ghi đám mây xám trên cùng server, lịch sử DNS cũ, hoặc server tự gửi email trực tiếp.
- Response nào cũng có header `cf-ray` (ID của request, kết thúc bằng mã data center) và `server: cloudflare`. Đưa ray ID khi hỏi support của Cloudflare về một request.

```text
$ curl -sI https://thaihuyhoang.me/ | grep -iE '^(server|cf-ray|cf-cache-status):'
server: cloudflare
cf-cache-status: DYNAMIC
cf-ray: a5ef15746a3ba8d5-SIN
```

## Các chế độ mã hoá SSL/TLS

Chế độ mã hoá quyết định kết nối 2. Các zone đang được chuyển dần sang **Automatic SSL/TLS**, chế độ mặc định, tự chọn chế độ an toàn nhất mà origin hỗ trợ và không bao giờ hạ một thiết lập đang có. Các chế độ tự chọn:

| Chế độ | Cloudflare → origin | Có nên dùng? |
|---|---|---|
| Off | HTTP trần, và người dùng cũng nhận HTTP | Không |
| Flexible | HTTP trần tới origin, trong khi người dùng thấy HTTPS | Tránh: traffic tới origin không được mã hoá |
| Full | HTTPS tới origin khi người dùng dùng HTTPS, **không kiểm** chứng chỉ (tự ký, hết hạn, sai tên đều được chấp nhận) | Chỉ là bước tạm để tiến tới Full (strict) |
| **Full (strict)** | Như Full, nhưng chứng chỉ phải hợp lệ (CA công khai hoặc Cloudflare Origin CA) và khớp tên host | **Có** |
| Strict (SSL-Only Origin Pull) | Luôn HTTPS tới origin và kiểm chứng chỉ, kể cả khi người dùng vào bằng HTTP | Khi origin không bao giờ được nhận HTTP trần |

- **Vòng lặp chuyển hướng kinh điển**: ở chế độ Flexible, Cloudflare nói HTTP với origin; origin chuyển hướng HTTP sang HTTPS; Cloudflare lại theo bằng HTTP; trình duyệt dừng với `ERR_TOO_MANY_REDIRECTS`. Chuyển sang Full (strict) kèm chứng chỉ trên origin là hết.
- Chứng chỉ origin cho Full (strict): dùng chứng chỉ công khai (Let's Encrypt) hoặc chứng chỉ **Cloudflare Origin CA**. Chứng chỉ Origin CA chỉ Cloudflare tin, trình duyệt thì không, nên dùng sau proxy thì ổn và vô dụng nếu có ngày bạn tắt proxy.
- Bật **Always Use HTTPS** ở edge thay vì chuyển hướng trên origin (site này: `http://` trả `301` sang `https://`), và chỉ đặt HSTS ở một nơi.

## Cache

- Mặc định Cloudflare cache theo **phần mở rộng của file** (ảnh, CSS, JS, font, file nén…) và **không cache HTML hay JSON**. Nó tôn trọng `Cache-Control` của origin: `private`, `no-store` và header `Set-Cookie` làm response không được cache; `no-cache` và `max-age=0` thì vẫn lưu nhưng mỗi lần đều xác thực lại với origin.
- Header `cf-cache-status` của response cho biết chuyện gì đã xảy ra:

| Giá trị | Ý nghĩa |
|---|---|
| `HIT` | Lấy từ cache của Cloudflare |
| `MISS` | Đủ điều kiện nhưng chưa có trong cache; lấy từ origin |
| `EXPIRED` | Có trong cache nhưng đã hết hạn; lấy lại từ origin |
| `REVALIDATED` | Có trong cache và đã cũ, nhưng origin xác nhận chưa đổi |
| `UPDATING` | Đã hết hạn, vẫn trả từ cache trong khi origin làm mới ở nền |
| `STALE` | Đã hết hạn, trả từ cache vì không liên lạc được origin |
| `BYPASS` | Đủ điều kiện lúc nhận request, nhưng response của origin không cache được (do header hoặc rule) |
| `DYNAMIC` | Mặc định không đủ điều kiện (HTML, response API); không tra cache chút nào |
| `NONE` / `UNKNOWN` | Cloudflare tự tạo response (một Worker, WAF chặn, một lần chuyển hướng) |

Trên site này, các trang trả `DYNAMIC` (`cache-control: public, max-age=0, must-revalidate`), còn asset có fingerprint trả `HIT` với `cache-control: public, max-age=31536000, immutable`. Đó là mẫu nên nhắm tới: **đưa hash nội dung vào tên file asset** và cache chúng một năm; không bao giờ phải purge.

- Muốn cache HTML hay response API, hoặc bỏ cache cho một đường dẫn, dùng **Cache Rules**. Nếu HTML được cache thì purge theo URL sau mỗi lần deploy; "Purge everything" dội một đợt traffic về origin.
- **Page Rules đã deprecated.** Việc gì mới thì dùng Cache Rules, Configuration Rules, Redirect Rules và Origin Rules.

## Lỗi: ý nghĩa và nên tìm ở đâu

| Lỗi hoặc triệu chứng | Ý nghĩa | Nguyên nhân thường gặp |
|---|---|---|
| 520 | Origin trả về response lạ hoặc rỗng | App crash giữa chừng, reset kết nối, hoặc gửi header quá lớn |
| 521 | Origin từ chối kết nối | Web server đang tắt, hoặc firewall chặn dải IP của Cloudflare |
| 522 | Kết nối tới origin bị timeout | Security group hay firewall lặng lẽ bỏ gói từ IP Cloudflare, origin quá tải, hoặc bản ghi trỏ sai IP |
| 523 | Không tới được origin | Sai địa chỉ IP, hoặc mạng hay routing của origin đang hỏng |
| 524 | Đã kết nối, nhưng không có HTTP response trong Proxy Read Timeout (125 giây) | Request chậm: export, báo cáo, query dài |
| 525 | Bắt tay TLS với origin thất bại (Full hoặc Full (strict)) | Không có gì nghe TLS ở cổng 443, sai SNI, không chung phiên bản TLS hay cipher |
| 526 | Chứng chỉ của origin không hợp lệ (Full (strict)) | Hết hạn, tự ký, hoặc cấp cho tên khác |
| 530 | Hiện kèm một lỗi 1xxx | Với Cloudflare Tunnel, thường là tunnel chưa kết nối |
| `ERR_TOO_MANY_REDIRECTS` | Vòng lặp chuyển hướng | Chế độ Flexible cộng với chuyển hướng HTTP sang HTTPS trên origin |
| Lỗi 1000 | Bản ghi được proxy trỏ về IP của Cloudflare | [Debug DNS](/vi/knowledge/dns-debugging-cloudflare/) |
| `413` khi upload file lớn | Body của request vượt giới hạn gói: 100 MB với Free và Pro, 200 MB với Business | Upload thẳng lên storage (presigned URL của S3/R2) |

Khoanh vùng một lỗi 52x:

1. **Hỏi thẳng origin, bỏ qua Cloudflare**, từ một máy được phép tới nó: `curl -sv --resolve app.example.com:443:<origin-ip> https://app.example.com/health`. Nếu cũng lỗi thì vấn đề ở origin, không phải Cloudflare.
2. **Xem log của origin** tìm request từ IP Cloudflare vào thời điểm đó. Không có dòng log nào là dấu hiệu lỗi mạng (521, 522, 523); có lỗi trong log là dấu hiệu lỗi ứng dụng (520, 524).
3. **Với 524**, việc chạy lâu không nên là một HTTP request duy nhất: khởi động job chạy nền rồi hỏi kết quả định kỳ. Chỉ gói Enterprise mới nâng được timeout (tới 6.000 giây).
4. **Với 525/526**, kiểm chứng chỉ của origin theo cách Cloudflare nhìn thấy: `openssl s_client -connect <origin-ip>:443 -servername app.example.com` ([đọc output](/vi/knowledge/tls-certificates-secrets/#các-lệnh-sẽ-dùng)).

WebSocket được proxy, và HTTP/3 có sẵn ở edge bất kể origin hỗ trợ gì.

## IP thật của người dùng ở origin

Phía sau proxy, mọi request tới origin đều từ địa chỉ của Cloudflare. IP của người dùng nằm trong header **`CF-Connecting-IP`** (và được nối thêm vào `X-Forwarded-For`). Trong nginx, khôi phục nó bằng module real IP, chỉ tin header này khi tới từ dải IP của Cloudflare:

```nginx
# Dải IP của Cloudflare: https://www.cloudflare.com/ips-v4 và /ips-v6 (luôn giữ đồng bộ)
set_real_ip_from 173.245.48.0/20;
set_real_ip_from 103.21.244.0/22;
# ... mọi dải trong cả hai danh sách
real_ip_header CF-Connecting-IP;
```

Hãy sinh file này từ hai URL trên bằng công cụ quản lý cấu hình, vì danh sách thỉnh thoảng thay đổi. Vì sao tin header này từ bất kỳ ai khác sẽ cho client giả IP, kèm phép thử: [Nginx làm reverse proxy](/vi/knowledge/nginx-reverse-proxy/#một-cấu-hình-reverse-proxy-đầy-đủ).

## Không cho ai đi vòng qua Cloudflare

Nếu origin nhận traffic từ mọi nơi, kẻ tấn công tìm được IP của nó sẽ bỏ qua WAF, rate limit và chống DDoS. Ba cách bịt lỗ hổng đó, từ đơn giản tới mạnh nhất:

- **Firewall chỉ cho IP của Cloudflare**: chỉ mở 80/443 trên security group hay firewall của origin cho các dải IP Cloudflare công bố.
- **Authenticated Origin Pulls**: Cloudflare trình một chứng chỉ client cho origin (mTLS), và origin từ chối kết nối không có nó. Chứng chỉ global được mọi tài khoản Cloudflare dùng chung, nên nó chỉ chứng minh request đi qua Cloudflare; muốn chứng minh request đến từ **tài khoản của bạn** thì tải chứng chỉ riêng lên (mức zone hoặc theo hostname). Nó không áp dụng ở chế độ Off hay Flexible, và không dùng được cùng Tunnel.
- **Cloudflare Tunnel**: `cloudflared` chạy cạnh app và chỉ mở kết nối **đi ra** tới Cloudflare. Origin không cần IP công khai và không cần mở cổng vào nào.

```yaml
# /etc/cloudflared/config.yml
tunnel: 6ff42ae2-765d-4adf-8112-31c55c1551ef
credentials-file: /etc/cloudflared/6ff42ae2-765d-4adf-8112-31c55c1551ef.json

ingress:
  - hostname: app.example.com
    service: http://localhost:8000
  - hostname: grafana.example.com
    service: http://localhost:3000
  - service: http_status:404 # rule bắt-tất-cả bắt buộc ở cuối
```

```text
$ cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
OK
$ cloudflared tunnel --config /etc/cloudflared/config.yml ingress rule https://grafana.example.com/d/abc
Matched rule #1
	hostname: grafana.example.com
	service: http://localhost:3000
```

Thiếu rule bắt-tất-cả ở cuối, việc kiểm tra thất bại với `The last ingress rule must match all URLs (i.e. it should not have a hostname or path filter)`. Tunnel cũng có thể được tạo và cấu hình hoàn toàn từ dashboard, khi đó `cloudflared` chỉ cần token.

**Công cụ nội bộ** (Grafana, trang admin, staging) không nên nằm trên internet mở kể cả khi đứng sau Cloudflare. Đặt chúng sau **Cloudflare Access** (Zero Trust): người dùng đăng nhập bằng identity provider của bạn trước khi bất kỳ request nào tới được app.

## Những thiết lập bảo mật nên biết

- **WAF managed rules** chặn các kiểu tấn công phổ biến (SQL injection, CVE đã biết); với API, bắt đầu ở chế độ log rồi mới chặn.
- **Rate limiting rules** bảo vệ trang đăng nhập và các endpoint tốn kém ngay ở edge, trước khi traffic tới origin.
- **Under Attack Mode** đặt một thử thách trước mọi người dùng trong lúc bị tấn công; nó làm hỏng client API, nên giới hạn phạm vi bằng rule khi có thể.
- Giới hạn API token ở đúng các zone và quyền mà công cụ cần, và quản lý zone, bản ghi, rule bằng Terraform provider của Cloudflare, để thay đổi được review như code ([Terraform](/vi/knowledge/terraform-essentials/)).

## Đi xa hơn

- **Workers** cho logic ở edge (chuyển hướng, sửa header, A/B test), và **R2** làm storage tương thích S3 không tính phí egress.
- **Load Balancing** có health check giữa nhiều origin hoặc region.
- **Logpush** để đẩy log request (kèm ray ID, trạng thái cache và thời gian của origin) sang S3 hoặc nền tảng log.
- **Spectrum** để proxy các giao thức không phải HTTP (SSH, game server, MQTT) ở các gói trả phí.
