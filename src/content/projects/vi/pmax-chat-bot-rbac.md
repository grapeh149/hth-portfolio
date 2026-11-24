---
title: Google Chat bot có phân quyền ghi dữ liệu
summary: Google Chat bot ghi dữ liệu vào database PostgreSQL của công ty, có phân quyền theo vai trò và audit log cho từng thao tác.
tagline: "Ghi dữ liệu vào PostgreSQL ngay từ Google Chat, có kiểm tra vai trò và audit log cho mỗi lần ghi."
coverAlt: "Sơ đồ: hai người dùng yêu cầu bot Google Chat ghi dữ liệu. Bot kiểm tra vai trò; yêu cầu của người A được ghi vào PostgreSQL, của người B dừng lại ở bot, và cả hai đều có trong audit log trên Google Sheets."
---

## Bối cảnh

Mọi người trong workspace công ty cần gửi dữ liệu vào database PostgreSQL trên AWS ngay từ Google Chat, trong khi công ty vẫn kiểm soát được ai được phép ghi và lưu lại mọi thao tác.

## Cách hoạt động

```plaintext
người dùng trên Google Chat
  │
  ▼
bot trên AWS Lightsail (Google Cloud API)
  ├─► kiểm tra vai trò ── được phép ──► ghi PostgreSQL (AWS)
  └─► audit log (Google Sheets): người dùng, hành động, kết quả
```

## Quyết định và lý do

- **Kiểm tra vai trò trước mỗi lần ghi.** Chỉ người có vai trò phù hợp mới ghi được dữ liệu vào database; với người khác, yêu cầu dừng lại ở bot.
- **Ghi log mọi thao tác, không chỉ lần ghi.** Audit log lưu người dùng, hành động và kết quả, nên mỗi thay đổi đều truy được về một người, và xem được mà không cần quyền vào database.
- **Làm ngay trên công cụ mọi người đang dùng.** Ghi từ Google Chat nghĩa là không phải học công cụ mới và không phải cấp quyền database cho ai.

## Kết quả

- Chỉ người có vai trò phù hợp mới thay đổi được dữ liệu, và họ làm ngay trên công cụ đã dùng hằng ngày.
- Mỗi lần ghi đều truy được về một người, một hành động và kết quả của nó trong audit log.
