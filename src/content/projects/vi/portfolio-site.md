---
title: Trang portfolio
role: Cá nhân
summary: Chính trang web này. Portfolio tĩnh, hai ngôn ngữ, mỗi công việc và dự án là một file Markdown.
todo:
  - { text: "Dựng site tĩnh bằng Astro content collections", done: true }
  - { text: "Nội dung tiếng Anh và tiếng Việt", done: true }
  - { text: "Đẩy repository lên GitHub", done: true }
  - { text: "CI/CD: GitHub Actions deploy lên Cloudflare Pages mỗi lần push", done: true }
  - { text: "Gắn tên miền riêng, DNS và TLS qua Cloudflare", done: true }
  - { text: "Đăng ghi chú đầu tiên (runbook hoặc post-mortem)", done: true }
  - { text: "Security headers và Content Security Policy", done: true }
  - { text: "Ảnh xem trước khi chia sẻ link (Open Graph)", done: true }
  - { text: "Lighthouse ≥ 95 trên mọi trang", done: true }
  - { text: "Cho cả www.thaihuyhoang.me vào được", done: true }
  - { text: "Đăng case study công việc ở PMAX", done: false }
  - { text: "Chuyển sang Node 24 và nâng Astro (bản vá bảo mật)", done: true }
---

## Vì sao làm

Tôi cần một chỗ để ghi lại kinh nghiệm và dự án, kể cả những dự án chưa bắt đầu, và sửa dễ như sửa một file văn bản.

## Cách hoạt động

- Astro build mọi thứ ra HTML tĩnh, trên trang gần như không có JavaScript.
- Mỗi công việc, mỗi dự án là một file Markdown được kiểm theo schema. Gõ sai ngày thì build báo lỗi chứ không làm hỏng trang.
- Bản tiếng Anh là bản chính. Bản tiếng Việt nằm cạnh, chỗ nào chưa dịch thì tự lấy tiếng Anh.
- Push lên nhánh chính là site tự build và deploy lại.
- Có security headers và Content Security Policy: chỉ chạy script của chính site, script nội tuyến được cho phép bằng hash.
