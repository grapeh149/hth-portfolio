---
title: Self-hosted CI/CD for PMAX's internal platforms
status: done
start: 2026-09-01
role: DevOps Engineer @ PMAX
tags: [GitLab CI/CD, GitLab Runner, Docker, AWS ECR, AWS Lightsail, Cloudflare, Bash]
summary: Self-hosted GitLab Runners and pipelines that build, push and deploy staging services for four internal platforms, cutting a release from about 20 minutes to about 5.
draft: false
featured: true
order: 1
metric:
  value: "20 → 5 min"
  label: time per staging release, before → after
cover: ../../assets/projects/pmax-ci-cd-self-hosted-runners-dark.png
coverLight: ../../assets/projects/pmax-ci-cd-self-hosted-runners-light.png
tagline: "Self-hosted GitLab Runners that build, push and deploy four internal platforms to staging."
coverAlt: "Diagram: CreativeOS, MediaOS, CompanyOS and FinOS feed one self-hosted GitLab Runner that builds with a Docker layer cache, pushes to AWS ECR and deploys to staging. Bars below compare about 20 minutes by hand with about 5 minutes through the pipeline."
---

## Context

PMAX runs four internal platforms: CreativeOS, MediaOS, CompanyOS and FinOS. Staging builds were done by hand, and the shared GitLab runners came with CI-minute limits and no Docker cache carried over between pipelines.

## How it works

```plaintext
merge
  │
  ▼
GitLab CI ── self-hosted runner (Linux VPS / AWS Lightsail)
  │          Docker executor + Docker layer cache
  ├─► docker build
  ├─► docker push ──► AWS ECR
  └─► deploy ──► staging
```

## Decisions

- **Self-hosted runners instead of GitLab's shared ones.** Pipelines get build capacity we control, there is no CI-minute quota to watch, and Docker layers stay cached on the runner between pipelines.
- **Docker executor.** Every job starts in a fresh container, so one service's build cannot leave files or tools behind for the next, while the image layers on the host are still reused.
- **One pipeline shape for every service.** Build, push to AWS ECR, deploy: the same three steps on all four platforms, so merging is the only manual step left.
- **Runbooks written before they are needed.** Deployment, rollback and Runner recovery are documented in English, so whoever is on call can bring a runner back or roll a release back by following the steps.
- **The edges too.** DNS records, TLS and proxy settings live on Cloudflare, and routine server and deployment tasks are Bash scripts rather than manual steps.

## Result

- A release takes **about 5 minutes instead of about 20**.
- Nobody builds staging images by hand any more: merging deploys.
- Builds run on capacity we control, with cached layers and no minute quota.
