---
title: PostgreSQL monitoring on Amazon RDS with Grafana
status: done
start: 2026-09-01
role: DevOps Engineer @ PMAX
tags: [Grafana, Amazon RDS, PostgreSQL, CloudWatch]
summary: Grafana dashboards for Amazon RDS PostgreSQL built from CloudWatch metrics and logs, tested on staging before going to production.
featured: true
order: 2
draft: false
tagline: "Grafana dashboards for RDS PostgreSQL: CPU, connections, storage, latency and slow queries."
cover: ../../assets/projects/pmax-rds-monitoring-grafana-dark.png
coverLight: ../../assets/projects/pmax-rds-monitoring-grafana-light.png
coverAlt: "Diagram: metrics and logs from Amazon RDS PostgreSQL go to CloudWatch, then to a Grafana dashboard with panels for CPU, connections, storage left, latency and slow queries. The curves are schematic, not live data."
---

## Context

The team needed one place to see how the PostgreSQL databases on Amazon RDS are doing: how busy they are, how much space is left, how fast they answer, and which queries are slow.

## How it works

```plaintext
Amazon RDS PostgreSQL (staging, then production)
  │  metrics + database logs
  ▼
Amazon CloudWatch
  │
  ▼
Grafana dashboards
  CPU · connections · storage · latency · slow queries
```

| Signal | What it shows |
|---|---|
| CPU | How busy the instance is |
| Connections | How many clients are connected, and whether that number keeps climbing |
| Storage | How much space is left before the disk fills up |
| Latency | How long reads and writes take |
| Slow queries | Which queries take the longest, taken from the database logs |

## Decisions

- **CloudWatch as the data source.** RDS is a managed service with no server to install an agent on, and it already publishes its metrics to CloudWatch; the database logs go there too, so one source covers both.
- **Five signals, not every metric.** They answer the questions that come up in practice: is it busy, is it about to fill up, is it slow, and which query is to blame.
- **Staging first.** The dashboards were built and checked against the staging database, and rolled out for production once they showed the right data.

## Result

The team can see CPU, connections, storage, latency and slow queries for the production PostgreSQL databases in Grafana, on dashboards that were proven on staging before they went live.
