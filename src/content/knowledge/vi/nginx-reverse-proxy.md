---
title: "Nginx làm reverse proxy: quy tắc proxy_pass, header, timeout, TLS, rate limit, và debug 502, 504"
summary: Nginx chọn location ra sao, quy tắc dấu gạch chéo cuối trong proxy_pass âm thầm viết lại URL, một cấu hình reverse proxy đầy đủ với TLS, IP thật của client, WebSocket, rate limit và phân giải lại upstream, cái bẫy add_header, và ý nghĩa của 502, 504, 413, 429 kèm đúng dòng log.
---

Dành cho người đặt nginx trước một ứng dụng; bài giả định bạn biết HTTP cơ bản cùng [NAT và load balancer](/vi/knowledge/networking-fundamentals/#nat). Mọi hành vi mô tả ở đây đã được thử trên nginx 1.30 trong Docker, đứng trước một backend nhỏ in lại đường dẫn và header nó nhận được, và kiểm lại trên nginx 1.30.7 ngày 23/11/2026. Các dòng log được chép từ những lần chạy đó. Chứng chỉ xem ở [TLS và secret](/vi/knowledge/tls-certificates-secrets/). Bài này là nơi giải thích chính về IP thật của client sau proxy (`X-Forwarded-For`, `real_ip`) và mã trạng thái HTTP phía sau proxy.

## Nginx chọn location như thế nào

Với mỗi request, nginx chọn một khối `location`:

1. Khớp chính xác `location = /path` thắng ngay lập tức.
2. Nếu không, nginx tìm **prefix khớp dài nhất**. Nếu prefix đó có `^~`, nó thắng và bỏ qua mọi regex.
3. Nếu không, thử các **location regex** (`~` phân biệt hoa thường, `~*` không phân biệt) theo thứ tự xuất hiện trong file; cái khớp đầu tiên thắng.
4. Nếu không regex nào khớp, dùng prefix dài nhất ở bước 2.

```nginx
location = /          { return 200 "exact =\n"; }
location /static/     { return 200 "prefix /static/\n"; }
location ^~ /assets/  { return 200 "prefix ^~ /assets/\n"; }
location ~* \.(png|jpg)$ { return 200 "regex image\n"; }
location /            { return 200 "prefix / (fallback)\n"; }
```

```text
/                  -> exact =
/index.html        -> prefix / (fallback)
/static/app.js     -> prefix /static/
/static/logo.png   -> regex image          (regex thắng prefix dài hơn)
/assets/logo.png   -> prefix ^~ /assets/   (^~ chặn việc tìm regex)
/photos/cat.jpg    -> regex image
```

Trường hợp `/static/logo.png` hay làm người ta bất ngờ: một location regex nằm phía dưới file chiếm mất request của một prefix trông cụ thể hơn. Dùng `^~` cho những prefix bắt buộc phải thắng.

## proxy_pass: dấu gạch chéo cuối làm đổi URL

`proxy_pass` có phần URI hay không (bất cứ thứ gì sau host và cổng, kể cả chỉ là `/`) quyết định backend nhận được gì. Với request `/api/users?id=7`:

| Cấu hình | Backend nhận được |
|---|---|
| `location /api/ { proxy_pass http://app; }` | `/api/users?id=7`: URI được chuyển nguyên vẹn |
| `location /api/ { proxy_pass http://app/; }` | `/users?id=7`: prefix khớp `/api/` bị thay bằng `/` |
| `location /api { proxy_pass http://app/; }` | `//users?id=7` (prefix `/api` bị thay bằng `/`, để lại hai dấu gạch chéo), **và `/apiv2/x` biến thành `/v2/x`** |

- `proxy_pass` không có URI nghĩa là "chuyển đường dẫn nguyên như cũ". Có URI nghĩa là "thay prefix của location đã khớp bằng URI này".
- Giữ location và URI của `proxy_pass` đối xứng (cả hai kết thúc bằng `/`, hoặc không có URI). Dòng cuối cho thấy lý do: `location /api` khớp cả `/apiv2/…`, và việc thay thế sinh ra những đường dẫn không ai muốn.
- Với location regex hoặc có biến trong `proxy_pass`, nginx không thể thay prefix; khi đó hãy rewrite một cách tường minh.

## Một cấu hình reverse proxy đầy đủ

```nginx
resolver 127.0.0.11 valid=10s; # DNS của Docker ở đây; trong VPC là resolver của VPC (đầu dải CIDR + 2)

upstream app {
    zone app 64k;
    server backend:8000 resolve; # phân giải lại khi IP của backend thay đổi (nginx 1.27.3+)
    keepalive 32;
}

map $http_upgrade $connection_upgrade {
    default upgrade;
    ""      "";
}

limit_req_zone $binary_remote_addr zone=per_ip:10m rate=10r/s;

log_format timed '$remote_addr "$request" $status $body_bytes_sent '
                 'rt=$request_time uct=$upstream_connect_time urt=$upstream_response_time us=$upstream_status';

server {
    listen 80;
    server_name app.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    http2 on;
    server_name app.example.com;

    ssl_certificate     /etc/nginx/tls/fullchain.pem;
    ssl_certificate_key /etc/nginx/tls/app.key;
    ssl_protocols       TLSv1.2 TLSv1.3;
    add_header Strict-Transport-Security "max-age=31536000" always;

    access_log /var/log/nginx/access.log timed;
    client_max_body_size 10m;

    # Đứng sau load balancer: chỉ tin X-Forwarded-For từ các địa chỉ này
    set_real_ip_from 172.16.0.0/12;
    real_ip_header   X-Forwarded-For;
    real_ip_recursive on;

    location /api/ {
        limit_req zone=per_ip burst=20 nodelay;
        limit_req_status 429;

        proxy_pass http://app;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade           $http_upgrade;
        proxy_set_header Connection        $connection_upgrade;

        proxy_connect_timeout 5s;
        proxy_read_timeout    60s;
    }

    location / {
        root      /usr/share/nginx/html;
        try_files $uri $uri/ /index.html; # ứng dụng single-page: đường dẫn lạ trả về index.html
    }
}
```

Từng phần làm gì, và thử nghiệm cho thấy gì:

- **`upstream` với `keepalive`** dùng lại kết nối tới backend thay vì mở mới cho mỗi request. Nó cần `proxy_http_version 1.1` và header `Connection` không phải `close`; khối `map` gửi header `Connection` rỗng cho request thường (giữ keep-alive) và `upgrade` cho WebSocket.
- **`resolve` trong upstream** khiến nginx tra lại tên khi nó thay đổi. Không có nó, nginx phân giải hostname **một lần, lúc khởi động**. Trong thử nghiệm, container backend được tạo lại với IP mới: server dùng `resolve` trả về 200 trở lại trong vòng 10 giây (`valid` của resolver), còn server dùng `proxy_pass http://backend:8000` cứ gửi traffic tới IP cũ (`connect() failed (111: Connection refused)` → 502) cho tới khi reload nginx. Điều này quan trọng với container, service Kubernetes gọi theo tên, và load balancer của AWS, vốn có IP thay đổi.
- **Các header forward** cho backend biết host, IP client và scheme gốc (`X-Forwarded-Proto: https`), những thứ nó cần để tạo redirect và URL tuyệt đối. Backend đã nhận `host: app.example.com`, `xfp: https`, và IP client trong `X-Real-IP` và `X-Forwarded-For`.
- **`real_ip`** thay `$remote_addr` bằng IP client lấy từ `X-Forwarded-For`, nhưng chỉ khi request đến từ một địa chỉ trong `set_real_ip_from` (dải của load balancer). Không có giới hạn đó, client nào cũng tự nhận IP nào cũng được. Một tác dụng phụ thấy trong thử nghiệm: vì `$remote_addr` giờ là client, `$proxy_add_x_forwarded_for` thêm IP client lần thứ hai (`203.0.113.9, 203.0.113.9`). Hãy để backend dùng `X-Real-IP`, hoặc phần tử đầu tiên của `X-Forwarded-For`.
- **`http2 on`** là directive riêng từ nginx 1.25.1; cách viết cũ `listen 443 ssl http2` đã bị deprecated.
- **Server HTTP chỉ chuyển hướng** sang HTTPS, giữ nguyên đường dẫn và query string: `301 https://app.example.com/api/x`.
- **`try_files … /index.html`** trả về `index.html` của ứng dụng cho các route phía client như `/settings/profile`, còn file thật vẫn được phục vụ bình thường.

IP của client đi qua load balancer và nginx như thế nào. Khi thử với một container khác đóng vai client, header giả `X-Forwarded-For: 1.2.3.4` tới nơi thành `1.2.3.4, <IP client>` và nginx vẫn đặt `$remote_addr` là IP thật của client:

```plaintext
 client 203.0.113.9   (có thể giả X-Forwarded-For: 1.2.3.4)
      │
      ▼
 load balancer 172.18.0.5
      │   nối thêm địa chỉ nó thấy:
      │   X-Forwarded-For: 1.2.3.4, 203.0.113.9
      ▼
 nginx: request đến từ 172.18.0.5, nằm trong
      │   set_real_ip_from, nên header được tin;
      │   real_ip_recursive lấy địa chỉ chưa tin cuối cùng
      ▼
 $remote_addr = 203.0.113.9   (1.2.3.4 giả bị bỏ qua)
```

## Cái bẫy add_header

Các directive `add_header` được kế thừa từ cấp bao ngoài **chỉ khi cấp hiện tại không có `add_header` nào của riêng nó**. Một `add_header` trong location sẽ âm thầm làm mất mọi header đặt ở cấp server tại đó, kể cả HSTS và các header bảo mật:

```nginx
server {
    add_header X-Server-Level "yes" always;
    location /plain/ { proxy_pass http://app/; }
    location /extra/ { proxy_pass http://app/; add_header X-Location-Level "yes" always; }
}
```

```text
/plain/  ->  X-Server-Level: yes
/extra/  ->  X-Location-Level: yes        (X-Server-Level biến mất)
```

Hoặc lặp lại các header cấp server trong location (một file `include` giúp việc này), hoặc từ nginx 1.29.3 trở đi, thêm `add_header_inherit merge;`, cách này giữ các header kế thừa và thêm header mới. Để ý cả tham số `always`: không có nó, `add_header` chỉ áp cho response 2xx và 3xx, nên trang lỗi mất các header bảo mật của bạn.

## Timeout, kích thước và buffering

| Directive | Mặc định | Kiểm soát gì |
|---|---|---|
| `proxy_connect_timeout` | 60s | Thời gian thiết lập kết nối TCP tới backend. Giữ ngắn (vài giây) để backend chết thì báo lỗi nhanh |
| `proxy_read_timeout` | 60s | Thời gian giữa hai lần đọc từ backend, không phải tổng thời gian request. Vượt quá sẽ ra 504 |
| `proxy_send_timeout` | 60s | Thời gian giữa hai lần ghi tới backend |
| `client_max_body_size` | 1m | Body request lớn nhất; vượt quá thì client nhận 413 |
| `keepalive_timeout` | 75s | Kết nối client rảnh được giữ mở bao lâu |
| `proxy_buffering` | on | nginx đọc response của backend vào buffer rồi mới gửi đi. Tắt cho streaming (Server-Sent Events, long polling) |

- Khi nginx đứng sau ALB của AWS, keep-alive timeout của backend nên dài hơn idle timeout của load balancer (mặc định 60 giây), không thì load balancer dùng lại một kết nối mà nginx vừa đóng, và thỉnh thoảng bạn nhận 502 từ ALB.
- Chỉ tăng `proxy_read_timeout` cho những location cần (báo cáo, export), đừng tăng toàn cục.
- Upload file thường cần `client_max_body_size` lớn hơn ở đúng một location.

## Rate limit

```nginx
limit_req_zone $binary_remote_addr zone=per_ip:10m rate=10r/s;   # trong http {}
limit_req zone=per_ip burst=20 nodelay;                         # trong một location
limit_req_status 429;
```

- `rate` là tốc độ ổn định cho mỗi key, `burst` là số request được phép vượt trong một đợt tăng đột biến, còn `nodelay` phục vụ phần burst ngay lập tức thay vì giãn chúng ra.
- **Mã trạng thái mặc định cho request bị từ chối là 503**, trông như sự cố trên dashboard và khiến client thử lại. Hãy đặt `limit_req_status 429`.
- Trong thử nghiệm, 40 request liên tiếp cho ra 35 × 200 và 5 × 429, với dòng này trong error log: `limiting requests, excess: 20.300 by zone "per_ip", client: 172.18.0.1`.
- Đứng sau load balancer, `$binary_remote_addr` chỉ là IP của client nếu đã cấu hình `real_ip`; nếu không, mọi client dùng chung địa chỉ của load balancer và một người dùng bận rộn sẽ làm chậm tất cả.

## Khi có sự cố: mã trạng thái và dòng log tương ứng

Trước hết xem ai sinh ra mã lỗi. Các mã sau thường đến từ ứng dụng hoặc load balancer, không phải từ error log của nginx:

| Mã | Thường có nghĩa là |
|---|---|
| 301, 302, 307, 308 | Chuyển hướng. Vòng lặp chuyển hướng thường do TLS kết thúc ở load balancer trong khi ứng dụng bỏ qua `X-Forwarded-Proto` và cứ chuyển sang HTTPS |
| 401 / 403 | Chưa xác thực / đã xác thực nhưng không được phép, hoặc bị WAF hay rule IP chặn |
| 404 | Sai đường dẫn, nhầm virtual host (`server_name`), hoặc URI trong `proxy_pass` đã đổi đường dẫn (xem ở trên) |
| 500 | Ứng dụng lỗi: đọc log của nó |
| 503 | Không còn upstream khoẻ, quá tải, bảo trì, hoặc rate limit của nginx khi chưa đặt `limit_req_status` |

Với các mã do nginx sinh ra, access log cho biết chuyện gì đã xảy ra, error log cho biết vì sao. Với định dạng log `timed` ở trên, mỗi dòng có tổng thời gian (`rt`), thời gian kết nối và phản hồi của upstream (`uct`, `urt`) và mã trạng thái của upstream (`us`):

```text
203.0.113.9 "GET /api/orders HTTP/2.0" 200 123 rt=0.001 uct=0.000 urt=0.001 us=200
```

| Mã | Error log | Ý nghĩa |
|---|---|---|
| 502 | `connect() failed (111: Connection refused) while connecting to upstream` | Không có gì lắng nghe ở địa chỉ backend: ứng dụng chết, sai cổng, hoặc IP cũ (xem `resolve`) |
| 502 | `upstream prematurely closed connection while reading response header from upstream` | Backend đóng kết nối giữa chừng: nó crash, hoặc keep-alive timeout của nó ngắn hơn thời gian nginx dùng lại kết nối |
| 502 | `no live upstreams while connecting to upstream` | Mọi server trong nhóm upstream đều đã bị đánh dấu lỗi |
| 504 | `upstream timed out (110: Connection timed out) while reading response header from upstream` | Backend đã nhận request nhưng không trả lời trong `proxy_read_timeout`. Trong thử nghiệm, một request 4 giây với timeout 2 giây trả về 504 sau đúng 2,0 giây |
| 413 | (lỗi phía client, ghi log là `client intended to send too large body`) | Body lớn hơn `client_max_body_size` |
| 429 / 503 | `limiting requests, excess: … by zone …` | Chạm rate limit (503 nếu chưa đặt `limit_req_status`) |
| 499 | (chỉ có trong access log) | Client bỏ cuộc trước khi nginx trả lời, thường do timeout của client ngắn hơn thời gian backend xử lý |

Khi `urt` lớn còn `uct` nhỏ, backend đang chậm; khi `uct` lớn, vấn đề nằm ở việc kết nối (mạng, hàng đợi accept đầy, firewall). Khi không có thời gian upstream nào, nginx đã tự trả lời (redirect, file tĩnh, rate limit).

## Làm việc với cấu hình một cách an toàn

```bash
nginx -t                   # kiểm cú pháp, và kiểm file, chứng chỉ, key có nạp được không
nginx -T                   # in toàn bộ cấu hình nginx sẽ dùng, kèm mọi file include
nginx -s reload            # hoặc systemctl reload nginx: worker mới thay thế, không rớt kết nối
```

- Luôn `nginx -t` trước khi reload. Chứng chỉ và key không đi đôi với nhau sẽ báo lỗi ngay ở bước này với `key values mismatch`, thay vì ở lần restart sau.
- `nginx -T` trả lời câu "file nào đặt cái này?" khi cấu hình rải rác trong `conf.d/` và `sites-enabled/`.
- Trong image Docker chính thức, `/var/log/nginx/access.log` và `error.log` là symlink tới stdout và stderr của container: đọc bằng `docker logs`, đừng dùng `tail`.

## Đi xa hơn

- **Cache**: `proxy_cache` với `proxy_cache_valid` và `proxy_cache_use_stale` để tiếp tục phục vụ khi backend chết.
- **Các cách cân bằng tải**: `least_conn`, `ip_hash`/`hash` để giữ phiên, `max_fails` và `fail_timeout` cho health check thụ động (health check chủ động cần NGINX Plus hoặc proxy khác).
- **Header bảo mật và chi tiết TLS**: Mozilla SSL Configuration Generator, `Content-Security-Policy`, thiết lập OCSP và session resumption.
- **Các lựa chọn khác**: HAProxy cho cân bằng tải nâng cao, Caddy cho HTTPS tự động gần như không cần cấu hình, Envoy cho service mesh và Gateway API. Trên Kubernetes, lưu ý rằng controller Ingress-NGINX của cộng đồng đã ngừng bảo trì từ tháng 3/2026 ([chi tiết](/vi/knowledge/kubernetes-essentials/#một-deployment-đầy-đủ)).
- **Quan sát**: module `stub_status` cùng nginx-prometheus-exporter, và access log có thời gian gửi về Loki.
