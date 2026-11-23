# CLAUDE.md — hth-portfolio

Portfolio cá nhân, site tĩnh song ngữ (en mặc định, vi ở `/vi`). Astro 7 + Tailwind CSS 4 + TypeScript. Nội dung nằm hết trong `src/content/` dạng Markdown.

## Lệnh

```bash
npm run dev       # http://localhost:4321 — hiện cả bản nháp (draft: true)
npm run build     # astro check + astro build -> dist/ (ẩn bản nháp)
npm run preview   # xem bản build
npm run check     # kiểm type + schema content
npm run format    # prettier
npm run cv        # CV_full.tex -> public/CV_HoangThaiHuy.pdf (giữ số điện thoại; HIDE_PHONE=1 để bỏ)
npm run og        # scripts/og/og.html -> public/og.png (ảnh xem trước khi chia sẻ link, 1200×630)
npm run deploy    # build + đẩy lên Cloudflare Pages (production) = build + deploy:upload
```

CI/CD: `.github/workflows/deploy.yml` — push `main` thì build + deploy production (cần secret `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`), PR thì chỉ build. CI và máy local dùng chung `npm run deploy:upload`. Action được ghim theo commit SHA; nâng cấp thì đổi cả SHA lẫn comment phiên bản.

`deploy:upload` dùng `--branch main`: production branch của project Pages là `main` (đổi từ `production` ngày 2026-11-22 khi project bị nối Git). Sai tên nhánh thì bản deploy rơi vào Preview, site thật không đổi. **Tự build của Cloudflare (Git integration) phải luôn tắt**: chỉ GitHub Actions deploy. Mỗi trang có `<meta name="build-sha">` (CI truyền `PUBLIC_COMMIT_SHA`), smoke test trong CI chờ site thật chạy đúng commit vừa build.

Luôn chạy `npm run build` sau khi sửa và sửa đến khi sạch lỗi.

## Nguồn sự thật

- **`src/content/` là nguồn nội dung duy nhất** mà site đọc.
- Resume gốc: **`CV_full.tex` là bản chính** (đầy đủ nhất); `CV_Infras.tex` là bản rút gọn nhắm vị trí hạ tầng, có vài chi tiết bổ sung (Cloudflare/Bash ở PMAX, nhóm Networking, thiết kế VPC trong dự án ETL). Khi cập nhật CV thì đối chiếu cả hai rồi sửa `src/content/`. `PORTFOLIO.md` chỉ là bản nháp ban đầu.
- Schema: `src/content.config.ts`. Thêm field mới thì sửa schema trước, rồi component.

## Cấu trúc nội dung

| Loại | Bản gốc (tiếng Anh, đủ field) | Bản dịch tiếng Việt (tuỳ chọn) |
|---|---|---|
| Hồ sơ, kỹ năng, học vấn, chứng chỉ, giải thưởng | `src/content/profile/profile.md` | `src/content/profile/vi/profile.md` |
| Kinh nghiệm | `src/content/experience/<slug>.md` | `src/content/experience/vi/<slug>.md` |
| Dự án | `src/content/projects/<slug>.md` | `src/content/projects/vi/<slug>.md` |
| Trang Now (đang làm/đang học) | `src/content/now/now.md` (có `updated`) | `src/content/now/vi/now.md` (chỉ thân bài) |
| Ghi chú kiến thức (tab Knowledge) | `src/content/knowledge/<slug>.md` | `src/content/knowledge/vi/<slug>.md` |

- Bản dịch **chỉ chứa field chữ** (title, summary, role, location, todo...) và thân bài. Field bỏ trống sẽ lấy từ bản tiếng Anh; thân bài trống cũng lấy bản tiếng Anh. Logic ghép nằm ở `src/lib/content.ts`.
- Ghi chú kiến thức: `category` là một trong `src/lib/knowledge-categories.ts` (thêm chủ đề = sửa file đó + nhãn `kb.cat.*` en/vi trong `ui.ts`). File gốc có thể viết bằng tiếng Việt, khi đó đặt `lang: vi`; logic ở `src/lib/knowledge.ts`. Heading cấp 2–3 thành mục lục khi có ≥ 3 heading; khối code tự có nút Copy (`CodeCopy.astro`). Sơ đồ vẽ bằng ký tự khung (┌─┐│└┘) đặt trong khối ```` ```plaintext ```` để có line-height gọn (CSS trong `global.css`), các đường kẻ dọc mới liền mạch; giữ mỗi dòng ≤ 64 ký tự và kiểm thẳng hàng trước khi đăng. Ô tìm kiếm ở `/knowledge` tìm toàn văn theo từng mục: chỉ mục được tạo lúc build bởi `src/lib/knowledge-search.ts` (cắt bài theo heading, anchor lấy từ heading đã render) và xuất ra `/knowledge/search.json`, `/vi/knowledge/search.json`; trang chỉ tải file này khi người dùng bắt đầu tìm, phím `/` để nhảy vào ô tìm kiếm.
- Slug = tên file (kebab-case, không dấu), phải trùng giữa bản gốc và bản dịch.
- Ngày dạng `YYYY-MM-DD`. Kinh nghiệm không có `end` = đang làm.
- Dự án: `status` là `done` | `in-progress` | `planned`; `featured: true` để hiện ở trang chủ; `todo` là checklist hiện ở card và trang chi tiết dự án (trang Roadmap đã bỏ; `/roadmap` chuyển hướng về `/projects` qua `public/_redirects`).
- `draft: true` → chỉ hiện khi `npm run dev`.
- Trong mảng YAML dạng `[a, b]`, phần tử có dấu phẩy phải đặt trong ngoặc kép: `"Cloudflare (DNS, TLS, proxy)"`.
- Ảnh dự án: `public/images/projects/<slug>-cover.png`, khai báo `cover: /images/projects/<slug>-cover.png`.

## Code

- `src/pages/` chỉ là lớp mỏng; trang `vi/` gọi cùng view với `lang="vi"`. Logic trang nằm ở `src/views/`.
- Chuỗi giao diện: `src/i18n/ui.ts` (thêm key vào cả `en` và `vi`).
- Màu dùng token CSS (`bg-bg`, `bg-surface`, `text-muted`, `text-accent`, `border-border`...) định nghĩa ở `src/styles/global.css`; dark mode qua `data-theme="dark"` trên `<html>`. Không hard-code màu.
- Link ra ngoài site luôn mở tab mới: `target="_blank" rel="noopener noreferrer"` + `<span class="sr-only"> {t("a11y.newTab")}</span>` (link chỉ có icon thì ghi vào `aria-label`). Link dạng chữ thêm class `ext` để hiện ↗, trừ link công ty trong mục kinh nghiệm và dòng "Currently" (công ty hiển thị màu `text-accent`, vai trò màu chữ chính, không ↗). Link trong Markdown được plugin `externalLinks` (Sätteri, trong `astro.config.mjs`) tự xử lý. Link nội bộ, `mailto:`, `tel:`, nút tải CV giữ cùng tab.
- Bảo mật: CSP do Astro tạo dạng `<meta>` (`security.csp` trong `astro.config.mjs`): script chỉ từ `'self'` hoặc theo hash. Script chọn theme nội tuyến nằm trong `src/lib/theme-init.mjs`, hash của nó được tính trong `astro.config.mjs`. Không thêm `<script is:inline>` mới (Astro không tự hash loại này); nếu bắt buộc phải thêm thì làm giống `theme-init.mjs`. `style-src` có `'unsafe-inline'` vì Shiki dùng style nội tuyến. Header còn lại (HSTS, frame-ancestors, Permissions-Policy, cache `/_astro/`) ở `public/_headers`. Kiểm thử header bằng `npx wrangler pages dev dist` (`astro preview` không áp `_headers`).
- Icon: `src/components/Icon.astro` (SVG inline, không dùng thư viện icon).
- Import alias `@/` = `src/`.

## Lưu ý môi trường

- Node **24** (`.nvmrc`, CI dùng cùng bản). Astro ghim **7.4.12**, `@astrojs/markdown-satteri` ghim đúng bản Astro dùng (hiện 0.4.10) để không có hai bản song song; nâng Astro thì nâng cả gói này. Trên Fedora, Node 24 là gói `nodejs24`; nếu `node -v` vẫn ra 22 thì lệnh `node` mặc định chưa được chuyển (`node-24`/`npm-24` vẫn dùng được).
- Khi deploy, đặt biến môi trường `SITE_URL` (VD: `https://example.pages.dev`) để canonical, hreflang, sitemap, robots dùng đúng domain.
