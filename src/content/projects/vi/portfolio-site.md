---
title: Trang portfolio
role: Cá nhân
summary: Chính trang web này. Portfolio tĩnh, hai ngôn ngữ, mỗi công việc và dự án là một file Markdown.
tagline: "Chính trang này: tĩnh, hai ngôn ngữ, CSP chặt, deploy bằng GitHub Actions có smoke test."
coverAlt: "Ảnh chụp chính trang web này: trang chủ nửa giao diện tối, nửa giao diện sáng và bản điện thoại tiếng Việt."
---

## Bối cảnh

Tôi cần một chỗ cho kinh nghiệm, dự án và ghi chú, sửa dễ như sửa một file văn bản, và được đưa lên theo đúng cách tôi đưa mọi thứ lên ở chỗ làm: qua pipeline, có kiểm tra, và có số đo cho thấy nó nhanh.

## Cách deploy

```plaintext
git push (main)
  │
  ▼
GitHub Actions
  ├─► npm ci
  ├─► astro check + astro build (kiểu, schema nội dung)
  ├─► wrangler pages deploy ──► Cloudflare Pages
  └─► smoke test: chờ site thật trả về <meta name="build-sha">
      của đúng commit này, rồi kiểm các trang
```

Pull request chỉ build; push lên `main` thì build và deploy.

## Quyết định và lý do

- **HTML tĩnh.** Astro dựng mọi thứ lúc build; JavaScript chỉ có vài script nhỏ được đóng gói cho nút đổi theme, bộ lọc, ô tìm kiếm, nút Copy và nút lên đầu trang.
- **Nội dung là Markdown có schema.** Mỗi công việc, dự án, ghi chú là một file Markdown được kiểm theo schema, gõ sai ngày thì build báo lỗi chứ không làm hỏng trang. Bản tiếng Việt nằm cạnh bản tiếng Anh, chỗ nào chưa dịch thì lấy tiếng Anh.
- **Content Security Policy chặt.** Chỉ chạy script của chính site hoặc script có hash SHA-256 tính lúc build; HSTS, frame-ancestors và Permissions-Policy đặt trong `_headers`.
- **Một đường duy nhất lên production.** Các action của GitHub Actions được ghim theo commit SHA, tự build của Cloudflare (nối Git) bị tắt, nên mọi phiên bản đang chạy đều là một commit đã qua pipeline.
- **Tải trước khi nhấn, không phải khi rê chuột.** Prefetch khi rê chuột làm trang giật khi cuộn với người dùng có extension chặn quảng cáo: trace Chrome cho thấy luồng chính của trình duyệt bị chiếm ~100 ms mỗi lần một link trôi qua dưới con trỏ. Giờ trang chỉ được tải trước khi nhấn vào link.

## Kết quả

Đo trên Chrome với CPU chậm 4 lần:

- Layout shift **0** ở trang chủ, Experience, Projects và trang ghi chú, cả hai ngôn ngữ.
- Cuộn **16,7 ms mỗi frame** (p95), đều 60 fps.
- Trang mới hiện **khoảng 0,1 giây** sau khi bấm.
