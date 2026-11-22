---
# NHÁP case study (viết từ CV). Điền các ô TODO rồi đặt draft: false để hiện trên site.
title: PostgreSQL monitoring on Amazon RDS with Grafana
status: done
start: 2026-09-01
role: DevOps Engineer @ PMAX
tags: [Grafana, Amazon RDS, PostgreSQL, CloudWatch]
summary: Grafana dashboards for Amazon RDS PostgreSQL built from CloudWatch metrics and logs, tested on staging before going to production.
draft: true
---

## Problem

> **TODO:** Trước khi có dashboard, team theo dõi database thế nào? Có lần nào database chậm hay đầy mà phát hiện muộn không?

## What I did

- Built **Grafana** dashboards for Amazon RDS PostgreSQL from **CloudWatch** metrics and logs.
- Covered the signals that matter for a database: CPU, connections, storage, latency and slow queries.
- Validated the dashboards in a staging environment before rolling them out to production.

> **TODO:** Grafana chạy ở đâu (tự host hay Grafana Cloud) và đọc CloudWatch bằng cách nào (data source CloudWatch, IAM role/user)? Slow query lấy từ log nào (`postgresql.log` xuất sang CloudWatch Logs)? Có đặt cảnh báo (alert) không, ngưỡng bao nhiêu?

## Result

> **TODO:** Dashboard đã giúp phát hiện hay xử lý được việc gì cụ thể (VD: một query chậm, sắp đầy storage, số connection tăng bất thường)?
