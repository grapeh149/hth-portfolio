---
title: "Monitoring with Prometheus, Grafana and Loki: metrics, PromQL, alerts that matter, and logs"
summary: What to monitor and why, how Prometheus collects metrics, the four metric types, PromQL that answers real questions, alert rules you can unit-test, Alertmanager routing, Grafana dashboards, and searching logs with Loki. Every query here was run on a live Prometheus and Loki.
category: observability
tags: [Prometheus, Grafana, Loki, PromQL, Alerting, Monitoring]
created: 2026-11-22
---

For anyone setting up or living with monitoring and alerting; it assumes Linux and Docker basics. Every PromQL and LogQL query in this note was run against Prometheus 3.16 with node_exporter and Loki 3.7.0, re-checked on 2026-11-23. The alert rules pass `promtool test rules` (promtool 3.16.0), and the Alertmanager config passes `amtool check-config` (amtool 0.35.0).

## What to monitor

Start from what users feel, then add what explains it:

- **The four golden signals** for anything that serves requests: **latency** (how long requests take, errors counted separately), **traffic** (requests per second), **errors** (the rate of failed requests), **saturation** (how full the most constrained resource is).
- **RED** for services: Rate, Errors, Duration. **USE** for resources like CPU, memory, disks and network links: Utilization, Saturation, Errors.
- **Alert on symptoms, investigate with causes.** "5% of checkout requests fail" deserves a page at 3 a.m. "CPU is at 90%" doesn't, unless users are affected; it belongs on a dashboard you open while investigating.

## How Prometheus works

The pieces, and which way data flows between them:

```plaintext
 node_exporter, app /metrics, blackbox_exporter
          ▲
          │ scrape (pull), every 15–60 s
 ┌────────┴───┐ alerts ┌──────────────┐ notify ┌─────────┐
 │ Prometheus │───────►│ Alertmanager │───────►│ chat,   │
 └────────▲───┘        │ groups,      │        │ on-call │
          │ PromQL     │ routes,      │        └─────────┘
          │            │ silences     │
          │            └──────────────┘
 ┌────────┴───┐ LogQL  ┌──────────────┐  push  ┌─────────┐
 │ Grafana    │───────►│ Loki         │◄───────│ Alloy   │
 └────────────┘        └──────────────┘        │ on each │
                                               │ host    │
                                               └─────────┘
```

- **Pull model**: Prometheus scrapes an HTTP endpoint (usually `/metrics`) on every target at a fixed interval, commonly 15 to 60 seconds. Every scrape also produces `up`: 1 if the scrape succeeded, 0 if not.
- **Exporters** translate systems that don't speak Prometheus: `node_exporter` for Linux hosts, `postgres_exporter`, `blackbox_exporter` for probing URLs and ports from the outside, cAdvisor and kube-state-metrics on Kubernetes.
- **A time series** is a metric name plus a set of labels: `http_requests_total{job="api", method="GET", code="200"}`. Each unique combination of labels is a separate series, stored in Prometheus's local database. Retention defaults to 15 days (`--storage.tsdb.retention.time`).
- **Pushgateway** exists for short batch jobs that finish before anyone could scrape them. It isn't a way to push metrics from long-running services.

Running `node_exporter` in a container shows the container's own filesystems unless you give it the host's view: `--net=host --pid=host -v /:/host:ro,rslave` and the flag `--path.rootfs=/host`. Installing it as a systemd service on the host avoids the question.

## The four metric types

| Type | What it is | How to query it |
|---|---|---|
| Counter | Only goes up (requests, bytes, errors); resets to 0 when the process restarts | Never graph the raw value. Use `rate()` or `increase()`, which handle resets |
| Gauge | Goes up and down (memory in use, queue length, temperature) | Use it directly, or `avg_over_time()`, `max_over_time()` |
| Histogram | Counts observations in buckets (`_bucket{le="…"}`), plus `_sum` and `_count` | `histogram_quantile()` on the rate of the buckets. Can be aggregated across instances |
| Summary | Quantiles computed inside the application | Can't be aggregated: averaging the p95 of ten pods doesn't give the p95 of the service |

**Cardinality** is what kills Prometheus servers. Every new label value creates a new series, and each series costs memory. Never put user IDs, emails, request IDs, full URLs or timestamps in labels. To find the metrics with the most series:

```text
topk(5, count by (__name__) ({__name__=~".+"}))
```

This query is expensive on a big server; the **Status → TSDB Status** page in the Prometheus UI shows the same, cheaply.

## PromQL that answers real questions

```text
# Which targets are down?
up == 0

# Requests per second by handler; rate() first, then sum
sum by (handler) (rate(http_requests_total[5m]))

# Error ratio (5xx / all)
sum(rate(http_requests_total{code=~"5.."}[5m])) / sum(rate(http_requests_total[5m]))

# 95th percentile latency for the whole service, and per handler
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))
histogram_quantile(0.95, sum by (handler, le) (rate(http_request_duration_seconds_bucket[5m])))

# Requests in the last hour (counter resets handled)
increase(http_requests_total[1h])
```

```text
# CPU usage per host, %
100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])))

# Memory in use, %, based on MemAvailable (page cache doesn't count as used)
100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)

# Disk usage per filesystem, %
100 * (1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay"})

# Free bytes expected in 24 hours, from the trend of the last 6 hours (negative = full before then)
predict_linear(node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"}[6h], 24 * 3600)

# Load per CPU core (above 1 means a queue)
node_load1 / count without (cpu, mode) (node_cpu_seconds_total{mode="idle"})

# Network receive, bits per second
rate(node_network_receive_bytes_total{device!="lo"}[5m]) * 8

# Share of time a disk was busy (1 = 100%)
rate(node_disk_io_time_seconds_total[5m])

# Uptime in seconds, and process restarts in the last hour
time() - node_boot_time_seconds
changes(process_start_time_seconds[1h])

# Alert when a whole job disappears (up == 0 can't fire for series that don't exist)
absent(up{job="api"})
```

Rules that prevent most wrong graphs:

- **`rate()` first, then aggregate.** `sum(rate(x[5m]))` is right; `rate(sum(x)[5m])` breaks on every counter reset.
- **The range must cover several scrapes.** With a 15-second scrape interval, `[1m]` holds only four samples and a missed scrape leaves gaps. In Grafana use `$__rate_interval`, which always covers at least four scrapes.
- **For histograms, keep `le` in the `by` clause** and aggregate the buckets' rates, never the quantiles themselves.
- **`rate()` is per-second average over the window; `irate()`** uses only the last two samples, so it's jumpy. Use `rate()` for alerts and most graphs.
- **Empty results have meaning.** The error ratio returns nothing when no 5xx series exist yet, which is fine for an alert but leaves a gap on a dashboard; `(sum(rate(...{code=~"5.."}[5m])) or vector(0)) / sum(rate(...[5m]))` shows 0 instead. `histogram_quantile` returns `NaN` when there was no traffic in the window (0 divided by 0).

## Alert rules, tested before they page anyone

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

- **`for:`** keeps the alert pending until the condition has held that long, so a single bad scrape doesn't page anyone.
- **`severity`** decides where it goes: `page` wakes someone up, `ticket` waits for working hours.
- **`runbook_url`** links to what to do. An alert without a next step trains people to ignore alerts.
- **Recording rules** (`record:`) precompute expensive expressions. The naming convention is `level:metric:operations`.
- A disk alert based on a trend (`predict_linear`) fires while there's still time to act, unlike a fixed "90% full" threshold that fires too late on a fast-filling disk and too early on a slow one.

Alert rules are code, so test them. `promtool` feeds made-up series through the rules and checks which alerts fire, with which labels and annotations:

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
      - eval_time: 6m # down for 4 minutes: still pending
        alertname: InstanceDown
        exp_alerts: []
      - eval_time: 7m # down for 5 minutes: firing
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
      # 100 requests per minute, 10 of them errors: 10% error rate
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

Run these in CI for the repository that holds your rules.

## Alertmanager: grouping, routing, silencing

Prometheus decides that an alert fires; Alertmanager decides who hears about it, how often, and when to keep quiet.

```yaml
route:
  receiver: team-chat
  group_by: [alertname, job]
  group_wait: 30s # wait a little to batch alerts that fire together
  group_interval: 5m # how often to send updates for a group that's already firing
  repeat_interval: 4h # re-send while still firing
  routes:
    - matchers: [severity="page"]
      receiver: oncall

inhibit_rules:
  # When a whole instance is down, don't also send every alert about that instance
  - source_matchers: [alertname="InstanceDown"]
    target_matchers: [alertname!="InstanceDown"]
    equal: [instance]

receivers:
  - name: team-chat
    slack_configs:
      - api_url_file: /etc/alertmanager/slack-webhook-url # the webhook URL stays out of this file
        channel: "#alerts"
        send_resolved: true
  - name: oncall
    webhook_configs:
      - url: https://oncall.example.com/hooks/alertmanager
        send_resolved: true
```

- **Grouping** turns fifty "instance down" alerts during a network outage into one notification.
- **Inhibition** silences the consequences when the cause is already alerting.
- **Silences** (in the UI or `amtool silence add`) mute alerts during planned maintenance. Give them an end time and a comment.
- Check the config and the routing tree before deploying: `amtool check-config alertmanager.yml` and `amtool config routes test --config.file=alertmanager.yml severity=page alertname=HighErrorRate`, which prints the receiver that alert would reach.

## Grafana dashboards that help during an incident

- **One dashboard per question.** A service overview (RED: requests, errors, p95 latency, then saturation), a host dashboard (USE), a database dashboard. Put the most important panels at the top.
- **Variables** make one dashboard serve every instance: a variable `instance` with the query `label_values(up{job="node"}, instance)`, then `{instance="$instance"}` in the panels.
- **Use `$__rate_interval`** inside `rate()` and `increase()` instead of a fixed `[5m]`. It adapts to the zoom level and always covers at least four scrapes.
- **Set units and thresholds** (bytes, seconds, percent), so nobody has to guess whether 0.2 means 20% or 200 ms.
- **Keep dashboards in git**: export the JSON and load it with provisioning files, or manage it with Terraform. Dashboards edited by hand in production drift and get lost.
- **Alert in one place.** Prometheus rules with Alertmanager, or Grafana alerting; running both for the same thing leads to duplicate or missing pages.
- For AWS services such as RDS, the CloudWatch data source reads the metrics directly; the [PostgreSQL note](/knowledge/postgresql-operations/) lists the RDS metrics worth alerting on.

## Logs with Loki

Loki indexes only the labels of each log stream, not the text, which makes it cheap to run. The consequence is the opposite of Prometheus's advice on labels being plentiful: **keep labels few and low-cardinality** (`app`, `env`, `namespace`, `level` at most), and search the content with filters.

```text
# All logs of a stream
{app="api", env="prod"}

# Lines that contain a string, or match a regex (case-insensitive), excluding health checks
{app="api"} |= "timeout"
{app="api"} != "healthz" |~ "(?i)error|exception"

# Parse JSON lines, then filter on the extracted fields
{app="api"} | json | level="error"
{app="api"} | json | duration_ms > 70
{app="api"} | json | status >= 500 | line_format "{{.path}} {{.msg}}"

# Metrics from logs: lines per level, and timeouts per second
sum by (level) (count_over_time({app="api"} | json [5m]))
sum(rate({app="api"} |= "timeout" [5m]))

# p95 of a numeric field in the logs
quantile_over_time(0.95, {app="api"} | json | unwrap duration_ms [5m]) by (app)
```

- Put the cheapest filter first: a label selector, then `|=` line filters, then parsers like `| json` or `| logfmt`.
- Log in JSON or logfmt from the application, so fields can be parsed instead of matched with regular expressions.
- **Promtail reached end of life on March 2, 2026.** Ship logs with **Grafana Alloy** (it has a migration tool for Promtail configs), or with another supported client such as the OpenTelemetry Collector.
- Logs explain a single request; metrics show the trend. Alert on metrics, including metrics derived from logs, and use logs to find out why.

## Keeping Prometheus itself healthy

- **Targets page** (`/targets`) shows every scrape, its last error and duration. A target that is up in the service but down here usually means a firewall, a wrong port, or a TLS or authentication problem.
- **Validate before reload**: `promtool check config prometheus.yml`, then reload with `SIGHUP` or `curl -X POST http://localhost:9090/-/reload` (the HTTP endpoint needs `--web.enable-lifecycle`).
- **Disk**: watch the TSDB size and set retention by time and/or size (`--storage.tsdb.retention.size`).
- **Monitor the monitor**: a second Prometheus, or a dead man's switch alert (an alert that always fires, with `expr: vector(1)`, and an external service that pages you when it stops arriving).

## Going further

- **SLOs and burn-rate alerts**: alert on how fast the error budget is being used, over a short and a long window together. The Google SRE Workbook's chapter on alerting on SLOs is the reference.
- **Long-term and HA storage**: Thanos or Grafana Mimir on object storage, with deduplication between two Prometheus replicas.
- **Tracing and OpenTelemetry**: traces (Tempo, Jaeger) to follow one request across services; OpenTelemetry for instrumenting once and sending metrics, logs and traces anywhere. Exemplars link a latency spike on a graph to the trace that caused it.
- **Native histograms** in Prometheus 3: higher resolution without choosing buckets in advance.
- **Kubernetes**: kube-prometheus-stack (Prometheus Operator, `ServiceMonitor`, kube-state-metrics) is the usual starting point.
