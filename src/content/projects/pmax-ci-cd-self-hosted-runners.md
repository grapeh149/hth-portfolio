---
# NHÁP case study (viết từ CV). Điền các ô TODO rồi đặt draft: false để hiện trên site.
# Không ghi tên server nội bộ, IP, token hay số liệu công ty không muốn công khai.
title: Self-hosted CI/CD for PMAX's internal platforms
status: done
start: 2026-09-01
role: DevOps Engineer @ PMAX
tags: [GitLab CI/CD, GitLab Runner, Docker, AWS ECR, AWS Lightsail, Bash]
summary: Self-hosted GitLab Runners and pipelines that build, push and deploy staging services for four internal platforms, cutting a release from about 20 minutes to about 5.
draft: true
---

## Problem

PMAX runs four internal platforms: CreativeOS, MediaOS, CompanyOS and FinOS. Staging services were built and deployed by hand, and pipelines on shared runners were limited by CI minutes and had no persistent Docker cache.

> **TODO:** Trước đó build/deploy cụ thể diễn ra thế nào, ai làm, hay gặp lỗi gì? Một hai câu là đủ.

## What I did

- Set up self-hosted **GitLab Runners** with the Docker executor on Linux VPS and **AWS Lightsail**, so pipelines get dedicated build capacity, Docker layer caching and no shared-runner minute limits.
- Built the GitLab CI/CD pipelines for staging services: build the Docker image, push it to **AWS ECR**, deploy. Deploys run automatically on merge.
- Scripted routine server and deployment tasks in Bash, and manage DNS, TLS and proxy settings on Cloudflare.
- Wrote runbooks and incident notes for deployment, rollback and Runner recovery.

```text
merge to main ──► GitLab CI (self-hosted runner, Docker executor, layer cache)
                     │
                     ├─► docker build
                     ├─► push image ──► AWS ECR
                     └─► deploy ──► staging
```

> **TODO:** Bước "deploy" làm thế nào (VD: SSH + `docker compose pull`, hay cách khác)? Mỗi runner bao nhiêu CPU/RAM, chạy bao nhiêu job song song? Rollback làm ra sao?

## Result

- A release went from **about 20 minutes to about 5**, and nobody builds staging images by hand any more.

> **TODO:** Có sự cố nào với runner đáng kể (đầy disk, cache hỏng...) và bạn xử lý thế nào? Một ví dụ thật sẽ làm bài này đáng đọc hơn nhiều.
