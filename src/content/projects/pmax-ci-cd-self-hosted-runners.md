---
title: Self-hosted CI/CD for PMAX's internal platforms
status: done
start: 2026-09-01
role: DevOps Engineer @ PMAX
tags: [GitLab CI/CD, GitLab Runner, Docker, AWS ECR, AWS Lightsail, Cloudflare, Bash]
summary: Self-hosted GitLab Runners and pipelines that build, push and deploy staging services for four internal platforms, cutting a release from about 20 minutes to about 5.
featured: true
draft: false
---

## Problem

PMAX runs four internal platforms: CreativeOS, MediaOS, CompanyOS and FinOS. Staging builds were done by hand, and the shared GitLab runners came with CI-minute limits and no Docker cache carried over between pipelines.

## What I did

**Runners.** I set up self-hosted GitLab Runners with the Docker executor on Linux VPS and AWS Lightsail. Pipelines get their own build capacity, Docker layers are cached between runs, and there is no shared-runner minute quota to watch.

**Pipelines.** Every staging service goes through the same three steps: build the Docker image, push it to AWS ECR, deploy. Merging is the only manual step left.

```text
merge ──► GitLab CI on a self-hosted runner (Docker executor, layer cache)
             ├─► docker build
             ├─► docker push ──► AWS ECR
             └─► deploy ──► staging
```

**Around the pipelines.** I manage DNS records, TLS and proxy settings on Cloudflare, and script routine server and deployment tasks in Bash.

**Operations.** I wrote runbooks and incident notes in English for deployment, rollback and Runner recovery, so whoever is on call can bring a runner back or roll a release back by following the steps.

## Result

- A release takes **about 5 minutes instead of about 20**.
- Nobody builds staging images by hand any more: merging deploys.
- Builds run on capacity we control, with cached layers and no minute quota.
