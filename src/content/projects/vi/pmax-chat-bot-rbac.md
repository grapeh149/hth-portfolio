---
title: Google Chat bot có phân quyền ghi dữ liệu
summary: Google Chat bot ghi dữ liệu vào database PostgreSQL của công ty, có phân quyền theo vai trò và audit log cho từng thao tác.
---

## Mục tiêu

Cho mọi người trong workspace công ty gửi dữ liệu vào database PostgreSQL trên AWS ngay từ Google Chat, đồng thời kiểm soát ai được phép ghi và lưu lại mọi thao tác.

## Tôi đã làm

- Làm một **Google Chat** bot cho workspace công ty bằng **Google Cloud API**.
- **Phân quyền theo vai trò (RBAC):** chỉ người có vai trò phù hợp mới ghi được dữ liệu vào database.
- **Audit log:** mọi thao tác được ghi lại trên Google Sheets gồm người dùng, hành động và kết quả.
- Bot chạy trên một instance **AWS Lightsail**.

```text
người dùng trên Google Chat ──► bot (AWS Lightsail) ──► kiểm tra vai trò ──► PostgreSQL (AWS)
                                         │
                                         └──► audit log (Google Sheets): người dùng, hành động, kết quả
```

## Kết quả

- Chỉ người có vai trò phù hợp mới thay đổi được dữ liệu, và họ làm ngay trên công cụ đã dùng hằng ngày.
- Mỗi lần ghi đều truy được về một người, một hành động và kết quả của nó trong audit log.
