---
# NHÁP case study (viết từ CV). Điền các ô TODO rồi đặt draft: false để hiện trên site.
title: Google Chat bot with role-based write access
status: done
start: 2026-09-01
role: DevOps Engineer @ PMAX
tags: [Google Chat, Google Cloud APIs, PostgreSQL, AWS Lightsail, RBAC]
summary: A Google Chat bot that lets staff write data to the company's PostgreSQL database, with role-based access control and an audit log of every interaction.
draft: true
---

## Problem

> **TODO:** Bot dùng để làm gì (nhập dữ liệu gì, cho phòng ban nào)? Trước đó dữ liệu được đưa vào database bằng cách nào?

## What I did

- Built a **Google Chat** bot for the company workspace using **Google Cloud APIs**.
- Added **role-based access control**: only users with the right role can write data to the AWS PostgreSQL database.
- Logged every interaction (user, action, status) to Google Sheets as an **audit log**.
- Hosted the bot on an **AWS Lightsail** instance.

```text
user in Google Chat ──► bot (AWS Lightsail) ──► role check ──► PostgreSQL (AWS)
                                  │
                                  └──► audit log (Google Sheets): user, action, status
```

> **TODO:** Bot viết bằng ngôn ngữ gì? Vai trò được lưu ở đâu và gán thế nào? Bot nhận tin nhắn qua HTTP endpoint hay Pub/Sub? Kết nối tới database có giới hạn quyền (user chỉ được INSERT/UPDATE bảng cần thiết) không?

## Result

> **TODO:** Bao nhiêu người dùng, tiết kiệm được việc gì, có lần audit log giúp truy ra vấn đề không?
