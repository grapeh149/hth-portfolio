---
title: Trang portfolio
role: Cá nhân
summary: Chính trang web này. Portfolio tĩnh, hai ngôn ngữ, mỗi công việc và dự án là một file Markdown.
todo:
  - { text: "Dựng site tĩnh bằng Astro content collections", done: true }
  - { text: "Nội dung tiếng Anh và tiếng Việt", done: true }
  - { text: "Đẩy repository lên GitHub", done: false }
  - { text: "Deploy lên Cloudflare Pages, đặt SITE_URL", done: false }
  - { text: "Gắn tên miền riêng, DNS và TLS qua Cloudflare", done: false }
  - { text: "Lighthouse ≥ 95 trên mọi trang", done: false }
  - { text: "Đăng ghi chú đầu tiên (runbook hoặc post-mortem)", done: false }
---

## Vì sao làm

Tôi cần một chỗ để ghi lại kinh nghiệm và dự án, kể cả những dự án chưa bắt đầu, và sửa dễ như sửa một file văn bản.

## Cách hoạt động

- Astro build mọi thứ ra HTML tĩnh, trên trang gần như không có JavaScript.
- Mỗi công việc, mỗi dự án là một file Markdown được kiểm theo schema. Gõ sai ngày thì build báo lỗi chứ không làm hỏng trang.
- Bản tiếng Anh là bản chính. Bản tiếng Việt nằm cạnh, chỗ nào chưa dịch thì tự lấy tiếng Anh.
- Push lên nhánh chính là site tự build và deploy lại.
