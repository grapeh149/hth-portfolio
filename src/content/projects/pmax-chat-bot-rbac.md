---
title: Google Chat bot with role-based write access
status: done
start: 2026-09-01
role: DevOps Engineer @ PMAX
tags: [Google Chat, Google Cloud APIs, PostgreSQL, AWS Lightsail, RBAC]
summary: A Google Chat bot that writes data to the company's PostgreSQL database, with role-based access control and an audit log of every interaction.
draft: true
---

## Goal

Let people in the company workspace send data to the PostgreSQL database on AWS straight from Google Chat, while controlling who is allowed to write and keeping a record of every action.

## What I did

- Built a **Google Chat** bot for the company workspace with **Google Cloud APIs**.
- **Role-based access control:** only users with the right role can write data to the database.
- **Audit log:** every interaction is recorded in Google Sheets with the user, the action and its status.
- Hosted the bot on an **AWS Lightsail** instance.

```text
user in Google Chat ──► bot (AWS Lightsail) ──► role check ──► PostgreSQL (AWS)
                                 │
                                 └──► audit log (Google Sheets): user, action, status
```

## Result

- Only people with the right role can change data, and they do it from a tool they already use every day.
- Every write can be traced back to a person, an action and its outcome in the audit log.
