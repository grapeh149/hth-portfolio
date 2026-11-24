---
title: Google Chat bot with role-based write access
status: done
start: 2026-09-01
role: DevOps Engineer @ PMAX
tags: [Google Chat, Google Cloud APIs, PostgreSQL, AWS Lightsail, RBAC]
summary: A Google Chat bot that writes data to the company's PostgreSQL database, with role-based access control and an audit log of every interaction.
featured: true
order: 3
draft: false
tagline: "Writes to PostgreSQL from Google Chat, with a role check and an audit log for every write."
cover: ../../assets/projects/pmax-chat-bot-rbac-dark.png
coverLight: ../../assets/projects/pmax-chat-bot-rbac-light.png
coverAlt: "Diagram: two users ask the Google Chat bot to write a record. The bot checks the role; user A's write goes to PostgreSQL, user B's stops at the bot, and both appear in the audit log in Google Sheets."
---

## Context

People in the company workspace needed to send data to the PostgreSQL database on AWS straight from Google Chat, while the company controls who is allowed to write and keeps a record of every action.

## How it works

```plaintext
user in Google Chat
  │
  ▼
bot on AWS Lightsail (Google Cloud APIs)
  ├─► role check ── allowed ──► write to PostgreSQL (AWS)
  └─► audit log in Google Sheets: user, action, status
```

## Decisions

- **Check the role before every write.** Only users with the right role can write data to the database; for everyone else the request stops at the bot.
- **Log every interaction, not only the writes.** The audit log records the user, the action and its status, so every change can be traced back to a person, and it can be read without access to the database.
- **Meet people where they already work.** Writing from Google Chat means no new tool to learn and no database access to hand out.

## Result

- Only people with the right role can change data, and they do it from a tool they already use every day.
- Every write can be traced back to a person, an action and its outcome in the audit log.
