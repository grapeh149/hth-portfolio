---
title: DevOps Engineer
company: PMAX - Total Marketing Partner
companyUrl: "https://pmax.com.vn"
# type: full-time        # điền nếu muốn hiện hình thức làm việc
# location: Ho Chi Minh City
start: 2026-09-01
tags: [GitLab CI/CD, GitLab Runner, Docker, AWS Lightsail, AWS ECR, Cloudflare, Bash, Grafana, CloudWatch, Amazon RDS, Google Cloud APIs]
summary: CI/CD, self-hosted runners, servers and monitoring for PMAX's four internal platforms.
---

- Set up and run self-hosted GitLab Runners (Docker executor) on Linux VPS and AWS Lightsail, so our pipelines have their own build capacity, Docker layer caching and no shared-runner minute limits.
- Built and maintain the GitLab CI/CD pipelines (build image, push to AWS ECR, deploy) for staging services on CreativeOS, MediaOS, CompanyOS and FinOS. Deploys now run on merge instead of by hand, and a release takes about 5 minutes instead of 20.
- Manage DNS records, TLS and proxy settings on Cloudflare, and script routine server and deployment tasks in Bash.
- Built a Google Chat bot for the company workspace with Google Cloud APIs. Only users with the right role can write to our AWS PostgreSQL database, and every interaction (user, action, status) is logged to Google Sheets. It runs on AWS Lightsail.
- Built Grafana dashboards for Amazon RDS PostgreSQL from CloudWatch metrics and logs (CPU, connections, storage, latency, slow queries), and tested them on staging before rolling them out to production.
- Wrote runbooks and incident notes in English for deployment, rollback and Runner recovery.
