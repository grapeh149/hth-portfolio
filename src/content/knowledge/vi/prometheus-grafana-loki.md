---
title: "Giám sát với Prometheus, Grafana và Loki: metric, PromQL, cảnh báo đáng tin, và log"
summary: Giám sát cái gì và vì sao, Prometheus thu metric thế nào, bốn loại metric, PromQL trả lời câu hỏi thật, rule cảnh báo có unit test, định tuyến bằng Alertmanager, dashboard Grafana, và tìm log với Loki. Mọi câu truy vấn trong bài đã được chạy trên Prometheus và Loki thật.
---

Dành cho người dựng hoặc sống chung với hệ thống monitoring và cảnh báo; bài giả định bạn biết Linux và Docker cơ bản. Mọi câu PromQL và LogQL trong bài đã được chạy trên Prometheus 3.16 với node_exporter và Loki 3.7.0, kiểm lại ngày 23/11/2026. Rule cảnh báo qua được `promtool test rules` (promtool 3.16.0), cấu hình Alertmanager qua được `amtool check-config` (amtool 0.35.0).

## Giám sát cái gì

Bắt đầu từ thứ người dùng cảm nhận, rồi thêm những thứ giải thích được nó:

- **Bốn tín hiệu vàng** cho mọi thứ phục vụ request: **độ trễ** (request mất bao lâu, request lỗi tính riêng), **lưu lượng** (request mỗi giây), **lỗi** (tỉ lệ request thất bại), **độ bão hoà** (tài nguyên hạn chế nhất đang đầy tới đâu).
- **RED** cho service: Rate, Errors, Duration. **USE** cho tài nguyên như CPU, bộ nhớ, ổ đĩa, đường mạng: Utilization, Saturation, Errors.
- **Cảnh báo theo triệu chứng, điều tra bằng nguyên nhân.** "5% request thanh toán thất bại" đáng để gọi người dậy lúc 3 giờ sáng. "CPU 90%" thì không, trừ khi người dùng bị ảnh hưởng; nó thuộc về dashboard để mở ra khi điều tra.

## Prometheus hoạt động thế nào

Các thành phần, và chiều dữ liệu chảy giữa chúng:

```plaintext
 node_exporter, /metrics của app, blackbox_exporter
          ▲
          │ scrape (pull), mỗi 15–60 giây
 ┌────────┴───┐ alerts ┌──────────────┐ notify ┌─────────┐
 │ Prometheus │───────►│ Alertmanager │───────►│ chat,   │
 └────────▲───┘        │ gom nhóm,    │        │ on-call │
          │ PromQL     │ định tuyến,  │        └─────────┘
          │            │ silence      │
          │            └──────────────┘
 ┌────────┴───┐ LogQL  ┌──────────────┐  push  ┌─────────┐
 │ Grafana    │───────►│ Loki         │◄───────│ Alloy   │
 └────────────┘        └──────────────┘        │ trên    │
                                               │ mỗi host│
                                               └─────────┘
```

- **Mô hình kéo (pull)**: Prometheus scrape một endpoint HTTP (thường là `/metrics`) trên mỗi target theo chu kỳ cố định, thường 15 tới 60 giây. Mỗi lần scrape còn sinh ra `up`: 1 nếu scrape thành công, 0 nếu không.
- **Exporter** chuyển đổi cho các hệ thống không nói được "tiếng" Prometheus: `node_exporter` cho máy Linux, `postgres_exporter`, `blackbox_exporter` để thăm dò URL và cổng từ bên ngoài, cAdvisor và kube-state-metrics trên Kubernetes.
- **Một time series** là tên metric cộng một tập label: `http_requests_total{job="api", method="GET", code="200"}`. Mỗi tổ hợp label khác nhau là một series riêng, lưu trong database cục bộ của Prometheus. Thời gian lưu mặc định 15 ngày (`--storage.tsdb.retention.time`).
- **Pushgateway** dành cho các batch job ngắn, kết thúc trước khi kịp bị scrape. Nó không phải cách để service chạy lâu dài đẩy metric lên.

Chạy `node_exporter` trong container thì nó chỉ thấy filesystem của chính container, trừ khi cho nó góc nhìn của máy chủ: `--net=host --pid=host -v /:/host:ro,rslave` và cờ `--path.rootfs=/host`. Cài thẳng trên máy chủ dưới dạng service systemd thì khỏi phải nghĩ tới chuyện này.

## Bốn loại metric

| Loại | Là gì | Truy vấn thế nào |
|---|---|---|
| Counter | Chỉ tăng (request, byte, lỗi); về 0 khi tiến trình restart | Đừng bao giờ vẽ giá trị thô. Dùng `rate()` hoặc `increase()`, chúng xử lý được việc reset |
| Gauge | Lên xuống được (bộ nhớ đang dùng, độ dài hàng đợi, nhiệt độ) | Dùng trực tiếp, hoặc `avg_over_time()`, `max_over_time()` |
| Histogram | Đếm số lần quan sát theo bucket (`_bucket{le="…"}`), cùng `_sum` và `_count` | `histogram_quantile()` trên rate của các bucket. Gộp được giữa các instance |
| Summary | Quantile được tính sẵn trong ứng dụng | Không gộp được: lấy trung bình p95 của mười pod không ra p95 của service |

**Cardinality** là thứ giết chết server Prometheus. Mỗi giá trị label mới tạo ra một series mới, và series nào cũng tốn bộ nhớ. Đừng bao giờ đặt user ID, email, request ID, URL đầy đủ hay timestamp vào label. Tìm các metric có nhiều series nhất:

```text
topk(5, count by (__name__) ({__name__=~".+"}))
```

Câu này nặng trên server lớn; trang **Status → TSDB Status** trong giao diện Prometheus cho thấy cùng thông tin mà rẻ hơn nhiều.

## PromQL trả lời câu hỏi thật

```text
# Target nào đang chết?
up == 0

# Request mỗi giây theo handler; rate() trước, sum sau
sum by (handler) (rate(http_requests_total[5m]))

# Tỉ lệ lỗi (5xx / tổng)
sum(rate(http_requests_total{code=~"5.."}[5m])) / sum(rate(http_requests_total[5m]))

# Độ trễ phân vị 95 của cả service, và theo từng handler
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))
histogram_quantile(0.95, sum by (handler, le) (rate(http_request_duration_seconds_bucket[5m])))

# Số request trong giờ qua (đã xử lý counter reset)
increase(http_requests_total[1h])
```

```text
# % CPU đang dùng của mỗi máy
100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])))

# % bộ nhớ đang dùng, dựa trên MemAvailable (page cache không tính là đã dùng)
100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)

# % dung lượng đã dùng của mỗi filesystem
100 * (1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay"})

# Số byte còn trống dự kiến sau 24 giờ, theo xu hướng 6 giờ qua (âm = đầy trước lúc đó)
predict_linear(node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"}[6h], 24 * 3600)

# Load trên mỗi nhân CPU (trên 1 nghĩa là có hàng đợi)
node_load1 / count without (cpu, mode) (node_cpu_seconds_total{mode="idle"})

# Lưu lượng mạng nhận vào, bit mỗi giây
rate(node_network_receive_bytes_total{device!="lo"}[5m]) * 8

# Tỉ lệ thời gian ổ đĩa bận (1 = 100%)
rate(node_disk_io_time_seconds_total[5m])

# Uptime tính bằng giây, và số lần tiến trình restart trong giờ qua
time() - node_boot_time_seconds
changes(process_start_time_seconds[1h])

# Cảnh báo khi cả job biến mất (up == 0 không thể kích hoạt cho series không tồn tại)
absent(up{job="api"})
```

Những quy tắc tránh được phần lớn biểu đồ sai:

- **`rate()` trước, gộp sau.** `sum(rate(x[5m]))` là đúng; `rate(sum(x)[5m])` hỏng mỗi khi counter reset.
- **Khoảng thời gian phải bao được vài lần scrape.** Với chu kỳ scrape 15 giây, `[1m]` chỉ có bốn mẫu và một lần scrape hụt là thủng dữ liệu. Trong Grafana hãy dùng `$__rate_interval`, luôn bao ít nhất bốn lần scrape.
- **Với histogram, giữ `le` trong mệnh đề `by`** và gộp rate của các bucket, không bao giờ gộp chính các quantile.
- **`rate()` là trung bình mỗi giây trên cả khoảng; `irate()`** chỉ dùng hai mẫu cuối nên giật cục. Dùng `rate()` cho cảnh báo và phần lớn biểu đồ.
- **Kết quả rỗng cũng có ý nghĩa.** Câu tỉ lệ lỗi trả về rỗng khi chưa có series 5xx nào, không sao với cảnh báo nhưng để lại khoảng trống trên dashboard; `(sum(rate(...{code=~"5.."}[5m])) or vector(0)) / sum(rate(...[5m]))` sẽ hiện 0. `histogram_quantile` trả về `NaN` khi không có traffic trong khoảng đó (0 chia 0).

## Rule cảnh báo, có test trước khi gọi ai dậy

```yaml
groups:
  - name: node
    rules:
      - alert: InstanceDown
        expr: up == 0
        for: 5m
        labels:
          severity: page
        annotations:
          summary: "{{ $labels.instance }} ({{ $labels.job }}) is down"
          runbook_url: https://wiki.example.com/runbooks/instance-down

      - alert: DiskWillFillIn24h
        expr: predict_linear(node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"}[6h], 24 * 3600) < 0
        for: 30m
        labels:
          severity: ticket
        annotations:
          summary: "{{ $labels.mountpoint }} on {{ $labels.instance }} will be full within 24 hours"

  - name: api
    rules:
      - record: job:http_requests:rate5m
        expr: sum by (job) (rate(http_requests_total[5m]))

      - alert: HighErrorRate
        expr: |
          sum by (job) (rate(http_requests_total{code=~"5.."}[5m]))
            / sum by (job) (rate(http_requests_total[5m])) > 0.05
        for: 10m
        labels:
          severity: page
        annotations:
          summary: "{{ $labels.job }}: {{ $value | humanizePercentage }} of requests fail"
```

- **`for:`** giữ cảnh báo ở trạng thái pending cho tới khi điều kiện kéo dài đủ lâu, để một lần scrape lỗi không gọi ai dậy.
- **`severity`** quyết định cảnh báo đi đâu: `page` đánh thức người trực, `ticket` chờ tới giờ làm việc.
- **`runbook_url`** trỏ tới hướng dẫn xử lý. Cảnh báo không có bước tiếp theo sẽ dạy mọi người lờ cảnh báo đi.
- **Recording rule** (`record:`) tính sẵn các biểu thức nặng. Quy ước đặt tên là `level:metric:operations`.
- Cảnh báo ổ đĩa dựa trên xu hướng (`predict_linear`) kêu khi vẫn còn thời gian xử lý, khác với ngưỡng cố định "đầy 90%" vốn kêu quá muộn với ổ đầy nhanh và quá sớm với ổ đầy chậm.

Rule cảnh báo là code, nên phải test. `promtool` đưa các series giả qua rule và kiểm cảnh báo nào kích hoạt, với label và annotation nào:

```yaml
# alerts_test.yml
rule_files:
  - alerts.yml

evaluation_interval: 1m

tests:
  - interval: 1m
    input_series:
      - series: 'up{job="api", instance="10.0.1.5:8080"}'
        values: "1 1 0 0 0 0 0 0 0"
    alert_rule_test:
      - eval_time: 6m # chết được 4 phút: vẫn pending
        alertname: InstanceDown
        exp_alerts: []
      - eval_time: 7m # chết được 5 phút: firing
        alertname: InstanceDown
        exp_alerts:
          - exp_labels:
              severity: page
              job: api
              instance: 10.0.1.5:8080
            exp_annotations:
              summary: "10.0.1.5:8080 (api) is down"
              runbook_url: https://wiki.example.com/runbooks/instance-down

  - interval: 1m
    input_series:
      # 100 request mỗi phút, 10 cái lỗi: tỉ lệ lỗi 10%
      - series: 'http_requests_total{job="api", code="200"}'
        values: "0+90x30"
      - series: 'http_requests_total{job="api", code="500"}'
        values: "0+10x30"
    alert_rule_test:
      - eval_time: 20m
        alertname: HighErrorRate
        exp_alerts:
          - exp_labels:
              severity: page
              job: api
            exp_annotations:
              summary: "api: 10% of requests fail"
```

```bash
promtool check rules alerts.yml
promtool test rules alerts_test.yml
promtool check config prometheus.yml
```

Chạy các lệnh này trong CI của repo chứa rule.

## Alertmanager: gom nhóm, định tuyến, tạm tắt

Prometheus quyết định một cảnh báo kích hoạt; Alertmanager quyết định ai được báo, báo bao lâu một lần, và khi nào nên im lặng.

```yaml
route:
  receiver: team-chat
  group_by: [alertname, job]
  group_wait: 30s # chờ một chút để gom các cảnh báo kích hoạt cùng lúc
  group_interval: 5m # bao lâu gửi cập nhật một lần cho nhóm đang firing
  repeat_interval: 4h # gửi lại nếu vẫn còn firing
  routes:
    - matchers: [severity="page"]
      receiver: oncall

inhibit_rules:
  # Khi cả một instance chết, đừng gửi thêm mọi cảnh báo khác về instance đó
  - source_matchers: [alertname="InstanceDown"]
    target_matchers: [alertname!="InstanceDown"]
    equal: [instance]

receivers:
  - name: team-chat
    slack_configs:
      - api_url_file: /etc/alertmanager/slack-webhook-url # URL webhook không nằm trong file này
        channel: "#alerts"
        send_resolved: true
  - name: oncall
    webhook_configs:
      - url: https://oncall.example.com/hooks/alertmanager
        send_resolved: true
```

- **Gom nhóm** biến năm mươi cảnh báo "instance down" trong lúc đứt mạng thành một thông báo.
- **Inhibition** dập các hệ quả khi nguyên nhân đã được cảnh báo.
- **Silence** (trên giao diện hoặc `amtool silence add`) tắt tiếng cảnh báo trong lúc bảo trì có kế hoạch. Luôn đặt thời điểm kết thúc và ghi chú.
- Kiểm cấu hình và cây định tuyến trước khi deploy: `amtool check-config alertmanager.yml` và `amtool config routes test --config.file=alertmanager.yml severity=page alertname=HighErrorRate`, lệnh này in ra receiver mà cảnh báo đó sẽ tới.

## Dashboard Grafana giúp được lúc có sự cố

- **Mỗi dashboard trả lời một câu hỏi.** Tổng quan service (RED: request, lỗi, độ trễ p95, rồi độ bão hoà), dashboard máy chủ (USE), dashboard database. Đặt các panel quan trọng nhất lên đầu.
- **Biến (variable)** cho một dashboard dùng được với mọi instance: biến `instance` với truy vấn `label_values(up{job="node"}, instance)`, rồi dùng `{instance="$instance"}` trong các panel.
- **Dùng `$__rate_interval`** bên trong `rate()` và `increase()` thay cho `[5m]` cố định. Nó tự điều chỉnh theo mức zoom và luôn bao ít nhất bốn lần scrape.
- **Đặt đơn vị và ngưỡng** (byte, giây, phần trăm), để không ai phải đoán 0.2 là 20% hay 200 ms.
- **Giữ dashboard trong git**: export JSON và nạp bằng file provisioning, hoặc quản lý bằng Terraform. Dashboard sửa tay trên production sẽ lệch dần rồi thất lạc.
- **Cảnh báo ở một nơi.** Rule của Prometheus với Alertmanager, hoặc Grafana alerting; chạy cả hai cho cùng một việc dẫn tới cảnh báo trùng hoặc sót.
- Với dịch vụ AWS như RDS, data source CloudWatch đọc thẳng metric; [bài PostgreSQL](/vi/knowledge/postgresql-operations/) liệt kê các metric RDS nên đặt cảnh báo.

## Log với Loki

Loki chỉ đánh index cho label của mỗi luồng log, không đánh index nội dung, nên chạy rất rẻ. Hệ quả là lời khuyên ngược với việc dùng label thoải mái: **giữ label ít và cardinality thấp** (`app`, `env`, `namespace`, nhiều nhất thêm `level`), còn nội dung thì tìm bằng filter.

```text
# Toàn bộ log của một luồng
{app="api", env="prod"}

# Dòng có chứa một chuỗi, hoặc khớp regex (không phân biệt hoa thường), bỏ qua health check
{app="api"} |= "timeout"
{app="api"} != "healthz" |~ "(?i)error|exception"

# Parse dòng JSON, rồi lọc theo các trường vừa tách ra
{app="api"} | json | level="error"
{app="api"} | json | duration_ms > 70
{app="api"} | json | status >= 500 | line_format "{{.path}} {{.msg}}"

# Metric từ log: số dòng theo level, và số timeout mỗi giây
sum by (level) (count_over_time({app="api"} | json [5m]))
sum(rate({app="api"} |= "timeout" [5m]))

# p95 của một trường số trong log
quantile_over_time(0.95, {app="api"} | json | unwrap duration_ms [5m]) by (app)
```

- Đặt filter rẻ nhất lên trước: label selector, rồi line filter `|=`, rồi mới tới parser như `| json` hay `| logfmt`.
- Cho ứng dụng ghi log dạng JSON hoặc logfmt, để parse được các trường thay vì phải dò bằng regex.
- **Promtail đã hết vòng đời từ ngày 2/3/2026.** Hãy gửi log bằng **Grafana Alloy** (có công cụ chuyển cấu hình từ Promtail sang), hoặc client khác còn được hỗ trợ như OpenTelemetry Collector.
- Log giải thích một request cụ thể; metric cho thấy xu hướng. Cảnh báo dựa trên metric, kể cả metric rút ra từ log, và dùng log để tìm nguyên nhân.

## Giữ cho chính Prometheus khoẻ

- **Trang Targets** (`/targets`) cho xem mọi lần scrape, lỗi gần nhất và thời gian scrape. Target mà service vẫn chạy nhưng ở đây báo down thường do firewall, sai cổng, hoặc lỗi TLS hay xác thực.
- **Kiểm trước khi reload**: `promtool check config prometheus.yml`, rồi reload bằng `SIGHUP` hoặc `curl -X POST http://localhost:9090/-/reload` (endpoint HTTP này cần cờ `--web.enable-lifecycle`).
- **Ổ đĩa**: theo dõi dung lượng TSDB và đặt thời gian lưu theo thời gian và/hoặc dung lượng (`--storage.tsdb.retention.size`).
- **Giám sát cả hệ thống giám sát**: một Prometheus thứ hai, hoặc cảnh báo kiểu dead man's switch (một cảnh báo luôn firing, `expr: vector(1)`, cùng một dịch vụ bên ngoài sẽ gọi bạn khi nó ngừng tới).

## Đi xa hơn

- **SLO và cảnh báo theo burn rate**: cảnh báo theo tốc độ tiêu hao error budget, trên một cửa sổ ngắn và một cửa sổ dài cùng lúc. Chương về cảnh báo theo SLO trong Google SRE Workbook là tài liệu chuẩn.
- **Lưu trữ dài hạn và HA**: Thanos hoặc Grafana Mimir trên object storage, khử trùng lặp giữa hai bản Prometheus.
- **Tracing và OpenTelemetry**: trace (Tempo, Jaeger) để theo một request qua nhiều service; OpenTelemetry để instrument một lần và gửi metric, log, trace đi đâu cũng được. Exemplar nối một đỉnh độ trễ trên biểu đồ với đúng trace gây ra nó.
- **Native histogram** trong Prometheus 3: độ phân giải cao hơn mà không phải chọn bucket từ trước.
- **Kubernetes**: kube-prometheus-stack (Prometheus Operator, `ServiceMonitor`, kube-state-metrics) là điểm xuất phát quen thuộc.
