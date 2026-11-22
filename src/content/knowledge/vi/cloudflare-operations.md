---
title: "Cloudflare cho vận hành: proxy, chế độ SSL, cache, lỗi 52x, IP thật của client, và khoá chặt origin"
summary: Điều gì thay đổi khi một bản ghi DNS được proxy, nên dùng chế độ SSL/TLS nào và vì sao Flexible gây vòng lặp chuyển hướng, Cloudflare quyết định cache cái gì, ý nghĩa của từng lỗi 52x và nên tìm ở đâu, lấy IP thật của người dùng ở origin, và ngăn kẻ tấn công đi vòng qua Cloudflare bằng firewall, authenticated origin pull hoặc Tunnel.
---

Các giới hạn và hành vi trong bài đã được đối chiếu với tài liệu Cloudflare vào tháng 11/2026; các header response lấy từ chính site này, vốn chạy sau Cloudflare, và cấu hình Tunnel đã được kiểm bằng `cloudflared` 2026.11. Sự cố uỷ quyền DNS và lỗi 1000 xem ở [Debug DNS](/vi/knowledge/dns-debugging-cloudflare/); deploy lên Pages xem ở [Cloudflare Pages với GitHub Actions](/vi/knowledge/cloudflare-pages-github-actions/).

## "Proxied" thay đổi những gì

Bản ghi DNS có đám mây cam (**proxied**) hoạt động rất khác với bản ghi đám mây xám (**DNS only**):

- DNS trả về **địa chỉ IP của Cloudflare**, không phải IP của origin. Người dùng kết nối tới data center Cloudflare gần nhất, rồi Cloudflare mở một **kết nối riêng** tới origin. TLS, cache, WAF và rate limit đều diễn ra ở giữa.
- Chỉ HTTP và HTTPS trên một số cổng nhất định được proxy: 80, 8080, 8880, 2052, 2082, 2086, 2095 cho HTTP và 443, 2053, 2083, 2087, 2096, 8443 cho HTTPS. **SSH, database, mail (đích của MX) và các giao thức khác phải để DNS only**, không thì đơn giản là không kết nối được.
- IP của origin chỉ được giấu chừng nào không có gì khác làm lộ nó: một bản ghi đám mây xám trên cùng server, lịch sử DNS cũ, hoặc server tự gửi email đi.
- Mọi response đều có header `cf-ray` (ID của request, kết thúc bằng mã data center) và `server: cloudflare`. Đưa ray ID khi hỏi Cloudflare support về một request cụ thể.

```bash
curl -sI https://thaihuyhoang.me/ | grep -iE '^(server|cf-ray|cf-cache-status):'
# server: cloudflare
# cf-cache-status: DYNAMIC
# cf-ray: a5e8ee0acad10960-HKG
```

## Các chế độ mã hoá SSL/TLS

Có hai kết nối TLS: người dùng → Cloudflare và Cloudflare → origin. Chế độ mã hoá quyết định kết nối thứ hai.

| Chế độ | Cloudflare → origin | Có nên dùng? |
|---|---|---|
| Off | HTTP thường, và người dùng cũng chỉ có HTTP | Không |
| Flexible | HTTP thường tới origin, trong khi người dùng thấy HTTPS | Tránh: traffic tới origin không được mã hoá |
| Full | HTTPS tới origin, chứng chỉ nào cũng được chấp nhận (kể cả tự ký hay hết hạn) | Chỉ là bước trung gian ngắn để lên Full (strict) |
| **Full (strict)** | HTTPS tới origin, chứng chỉ phải hợp lệ và khớp hostname | **Có** |

- **Vòng lặp chuyển hướng kinh điển**: ở chế độ Flexible, Cloudflare nói chuyện với origin bằng HTTP; origin chuyển hướng HTTP sang HTTPS; Cloudflare lại đi tiếp bằng HTTP; trình duyệt kết thúc với `ERR_TOO_MANY_REDIRECTS`. Chuyển sang Full (strict) với một chứng chỉ trên origin sẽ hết.
- Chứng chỉ origin cho Full (strict) có thể là chứng chỉ công khai (Let's Encrypt) hoặc chứng chỉ **Cloudflare Origin CA**. Chứng chỉ Origin CA chỉ được Cloudflare tin, trình duyệt thì không, nên dùng tốt khi đứng sau proxy và vô dụng nếu có lúc bạn tắt proxy.
- Bật **Always Use HTTPS** ở edge thay vì chuyển hướng ở origin, và đặt HSTS hoặc ở Cloudflare hoặc ở origin, đừng đặt cả hai với giá trị khác nhau.

## Cache

- Mặc định Cloudflare cache theo **phần mở rộng của file** (ảnh, CSS, JS, font, file nén…), và **không cache HTML hay JSON**. Cloudflare tôn trọng `Cache-Control` của origin; `private`, `no-store`, `no-cache`, `max-age=0` và header `Set-Cookie` đều khiến response không được cache.
- Header response `cf-cache-status` cho biết chuyện gì đã xảy ra:

| Giá trị | Ý nghĩa |
|---|---|
| `HIT` | Lấy từ cache của Cloudflare |
| `MISS` | Không có trong cache; lấy từ origin (và có lẽ giờ đã được cache) |
| `EXPIRED` / `REVALIDATED` | Có trong cache nhưng đã cũ; lấy lại / xác nhận không đổi |
| `STALE` / `UPDATING` | Phục vụ nội dung cũ trong lúc (hoặc vì) origin không tới được hoặc đang được làm mới |
| `BYPASS` | Origin hoặc một rule bảo không cache response này |
| `DYNAMIC` | Mặc định không đủ điều kiện cache (HTML, response của API) |

Trên site này, các trang trả về `DYNAMIC`, còn các asset có fingerprint trả về `HIT` với `cache-control: public, max-age=31536000, immutable`. Đó là mẫu nên hướng tới: **đặt hash nội dung vào tên file asset** và cache chúng một năm; không bao giờ phải purge.
- Để cache HTML hay response của API, hoặc bỏ qua cache cho một đường dẫn, dùng **Cache Rules**. Purge theo URL sau khi deploy nếu HTML được cache; "Purge everything" đổ một đợt traffic lớn về origin.
- **Page Rules là cơ chế cũ.** Cloudflare đang chuyển chúng sang Cache Rules, Configuration Rules, Redirect Rules và Origin Rules; dùng những loại này cho mọi thứ mới.

## Lỗi 52x: ý nghĩa và nên tìm ở đâu

| Lỗi | Ý nghĩa | Nguyên nhân thường gặp |
|---|---|---|
| 520 | Origin trả về response lạ hoặc rỗng | Ứng dụng crash giữa chừng, reset kết nối, hoặc gửi header quá lớn |
| 521 | Origin từ chối kết nối | Web server chết, hoặc firewall từ chối các dải IP của Cloudflare |
| 522 | Kết nối tới origin bị timeout | Security group hoặc firewall âm thầm bỏ gói từ IP Cloudflare, origin quá tải, hoặc bản ghi DNS trỏ nhầm IP |
| 523 | Không tới được origin | Sai địa chỉ IP, hoặc mạng/định tuyến của origin đang hỏng |
| 524 | Kết nối được nhưng không có response HTTP trong proxy read timeout (mặc định 125 giây) | Request chậm: export, báo cáo, query dài |
| 525 | Bắt tay TLS với origin thất bại (Full hoặc Full (strict)) | Không có gì lắng nghe TLS trên cổng 443, sai SNI, không có phiên bản TLS hay cipher chung |
| 526 | Chứng chỉ của origin không hợp lệ (Full (strict)) | Hết hạn, tự ký, hoặc cấp cho tên khác |
| 530 | Đi kèm với một lỗi 1xxx | Với Cloudflare Tunnel, thường là tunnel chưa kết nối |

Cách khoanh vùng:

1. **Hỏi thẳng origin, bỏ qua Cloudflare**, từ một máy được phép tới origin: `curl -sv --resolve app.example.com:443:<ip-origin> https://app.example.com/health`. Nếu cách này cũng lỗi, vấn đề nằm ở origin, không phải Cloudflare.
2. **Xem log của origin** tìm request từ IP của Cloudflare ở thời điểm đó. Không có dòng log nào chỉ ra vấn đề mạng (521, 522, 523); có lỗi trong log chỉ ra vấn đề ứng dụng (520, 524).
3. **Với 524**, việc chạy lâu không nên nằm trong một request HTTP: hãy khởi động một job chạy nền rồi hỏi kết quả sau. (Gói Enterprise có thể tăng timeout.)
4. **Với 525/526**, kiểm chứng chỉ của origin như Cloudflare thấy: `openssl s_client -connect <ip-origin>:443 -servername app.example.com` ([đọc output](/vi/knowledge/tls-certificates-secrets/#các-lệnh-sẽ-dùng)).

Vài giới hạn khác đáng biết: body request giới hạn 100 MB ở gói Free và Pro (200 MB ở Business), khiến upload lớn hỏng với lỗi 413; WebSocket được proxy; HTTP/3 có ở edge bất kể origin có hỗ trợ hay không.

## IP thật của người dùng ở origin

Đứng sau proxy, mọi request tới origin đều từ địa chỉ của Cloudflare. IP của người dùng nằm trong header **`CF-Connecting-IP`** (và được nối vào `X-Forwarded-For`). Trong nginx, khôi phục nó bằng module real IP, chỉ tin header này khi đến từ các dải của Cloudflare:

```nginx
# Các dải của Cloudflare: https://www.cloudflare.com/ips-v4 và /ips-v6 (giữ danh sách luôn đồng bộ)
set_real_ip_from 173.245.48.0/20;
set_real_ip_from 103.21.244.0/22;
set_real_ip_from 103.22.200.0/22;
# ... mọi dải trong cả hai danh sách
real_ip_header CF-Connecting-IP;
```

Danh sách thỉnh thoảng thay đổi, nên hãy sinh file này từ hai URL trên bằng công cụ quản lý cấu hình thay vì dán một lần rồi thôi. Thiếu nó, log, rate limit và allowlist IP ở origin đều thấy Cloudflare thay vì người dùng ([chi tiết với nginx](/vi/knowledge/nginx-reverse-proxy/#một-cấu-hình-reverse-proxy-đầy-đủ)).

## Không cho ai đi vòng qua Cloudflare

Nếu origin nhận traffic từ mọi nơi, kẻ tấn công tìm ra IP của nó sẽ bỏ qua được WAF, rate limit và chống DDoS. Ba cách để chặn, từ đơn giản tới chặt chẽ nhất:

- **Firewall chỉ cho IP của Cloudflare**: chỉ mở 80/443 trên security group hoặc firewall của origin cho các dải đã công bố của Cloudflare.
- **Authenticated Origin Pulls**: Cloudflare trình một chứng chỉ client cho origin (mTLS), và origin từ chối kết nối không có nó. Dùng chứng chỉ dùng chung của Cloudflare thì request đi qua các tài khoản Cloudflare khác vẫn lọt; hãy upload chứng chỉ riêng (per-hostname) để chặn cả những request đó.
- **Cloudflare Tunnel**: `cloudflared` chạy cạnh ứng dụng và mở các kết nối **chỉ đi ra** tới Cloudflare. Origin không cần IP công khai và không cần mở bất kỳ cổng chiều vào nào.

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

```bash
cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
cloudflared tunnel --config /etc/cloudflared/config.yml ingress rule https://grafana.example.com/d/abc   # rule nào khớp?
```

Thiếu rule bắt-tất-cả ở cuối, bước kiểm sẽ báo `The last ingress rule must match all URLs`. Tunnel cũng có thể tạo và cấu hình hoàn toàn từ dashboard, khi đó `cloudflared` chỉ cần token.

**Công cụ nội bộ** (Grafana, trang quản trị, staging) không nên nằm trên internet mở, kể cả khi đứng sau Cloudflare. Hãy đặt chúng sau **Cloudflare Access** (Zero Trust): người dùng đăng nhập bằng identity provider của công ty trước khi bất kỳ request nào tới được ứng dụng.

## Những thiết lập bảo mật nên biết

- **WAF managed rules** chặn các kiểu tấn công phổ biến (SQL injection, các CVE đã biết); với API, bắt đầu ở chế độ ghi log, rồi mới chặn.
- **Rate limiting rules** bảo vệ trang đăng nhập và endpoint tốn kém, ngay ở edge trước khi traffic tới origin.
- **Under Attack Mode** đặt một bước thử thách trước mọi người dùng trong lúc bị tấn công; nó làm hỏng client API, nên giới hạn phạm vi bằng rule khi có thể.
- Giới hạn API token chỉ với các zone và quyền mà công cụ cần, và quản lý zone, bản ghi, rule bằng Cloudflare Terraform provider để thay đổi được review như code ([Terraform](/vi/knowledge/terraform-essentials/)).

## Đi xa hơn

- **Workers** cho logic chạy ở edge (chuyển hướng, sửa header, A/B test), và **R2** cho lưu trữ tương thích S3 không tính phí dữ liệu đi ra.
- **Load Balancing** với health check giữa nhiều origin hoặc region.
- **Logpush** để gửi log request (kèm ray ID, trạng thái cache và thời gian origin) về S3 hoặc nền tảng log.
- **Spectrum** để proxy các giao thức không phải HTTP (SSH, game server, MQTT) ở các gói trả phí.
