---
title: PostgreSQL monitoring on Amazon RDS with Grafana
status: done
start: 2026-09-01
role: DevOps Engineer @ PMAX
tags: [Grafana, Amazon RDS, PostgreSQL, CloudWatch]
summary: Grafana dashboards for Amazon RDS PostgreSQL built from CloudWatch metrics and logs, tested on staging before going to production.
draft: true
---

## Goal

Give the team one place to see how the PostgreSQL databases on Amazon RDS are doing: how busy they are, how much space is left, how fast they answer, and which queries are slow.

## What I did

I built **Grafana** dashboards for Amazon RDS PostgreSQL on top of **CloudWatch** metrics and logs, covering the signals that say the most about a database's health:

| Signal | What it shows |
|---|---|
| CPU | How busy the instance is |
| Connections | How many clients are connected, and whether that number keeps climbing |
| Storage | How much space is left before the disk fills up |
| Latency | How long reads and writes take |
| Slow queries | Which queries take the longest, taken from the database logs |

I built and checked the dashboards against the staging database first, and rolled them out for production once they showed the right data.

## Result

The team can see CPU, connections, storage, latency and slow queries for the production PostgreSQL databases in Grafana, on dashboards that were proven on staging before they went live.
