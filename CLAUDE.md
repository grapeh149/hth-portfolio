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

## Chuẩn viết ghi chú Knowledge

Tab Knowledge là kho kiến thức để tra cứu thay cho các trang web khác. Mỗi bài phải đạt 6 tiêu chí:

1. **Chính xác.** Chạy thật mọi lệnh và ví dụ chạy được (Docker, k3s trong Docker, container thử) và chép **output thật** vào bài, không tự dựng output. Con số, giới hạn, giá, giá trị mặc định, tên tham số đối chiếu tài liệu chính thức (ghi phiên bản, tháng kiểm). Phần không chạy thử được thì nói rõ trong bài. **Lệnh phải chạy được nguyên văn** trong môi trường mà bài hướng dẫn dựng (không để placeholder kiểu `<tên pod>` khi có cách viết chạy được). Khi rà lại bài cũ, kiểm lại từng dữ kiện, không tin bản trước.
2. **Chất lượng.** Giải quyết được vấn đề thật trong công việc: kiến thức áp dụng được ngay, lời khuyên kèm lý do, chỉ ra đúng những bẫy hay gặp.
3. **Đầy đủ.** Phần cốt lõi dùng hằng ngày, cách xử lý sự cố thường gặp, và mục "Going further / Đi xa hơn" 3–5 ý.
4. **Dễ hiểu.** Câu mở đầu nói bài dành cho ai và cần biết gì trước (link bài nền). Định nghĩa thuật ngữ ngay lần đầu xuất hiện. Đi từ vấn đề tới giải pháp, từ đơn giản tới phức tạp.
5. **Trực quan.** Kiến trúc, luồng request, quan hệ giữa các thành phần thì vẽ sơ đồ; so sánh, triệu chứng → nguyên nhân thì dùng bảng; khái niệm trừu tượng thì có phép so sánh đời thường hoặc ví dụ cụ thể kèm output thật; quy trình thì đánh số từng bước. Người đọc lướt sơ đồ và bảng phải nắm được ý chính.
6. **Cô đọng.** Câu nào cũng mang thông tin: không nhắc lại điều chú thích trong code đã nói, không câu chuyển ý rỗng. Mỗi chủ đề chỉ giải thích kỹ ở **một bài chủ**, bài khác viết một câu rồi link sang. Hướng tới ≤ ~2.000 từ mỗi bài; dài hơn nhiều thì tách bài.

Bài chủ cho các chủ đề hay lặp: IP thật của client / `X-Forwarded-For` / real_ip → `nginx-reverse-proxy`; OIDC cho CI → `gitlab-ci-runners`; VPC, subnet, NAT gateway, security group → `vpc-design`; backup PostgreSQL → `postgresql-operations`; MTU, trạng thái TCP → `networking-fundamentals`; bảo mật TLS, secret → `tls-certificates-secrets`.

Bản tiếng Việt: dịch tự nhiên, giữ thuật ngữ tiếng Anh thông dụng (container, deploy, log…), nội dung tương đương bản tiếng Anh; anchor tiếng Việt khác bản tiếng Anh nên link chéo trong bản VI phải dùng anchor VI.

Kiểm trước khi xong: build sạch, không link/anchor hỏng, CSP đủ hash, tìm kiếm ra đúng mục, không tràn ngang ở màn 360px, deploy preview (`npx wrangler pages deploy dist --project-name hth-portfolio --branch preview --commit-dirty=true`, không dùng `npm run deploy:upload`).

## Code

- `src/pages/` chỉ là lớp mỏng; trang `vi/` gọi cùng view với `lang="vi"`. Logic trang nằm ở `src/views/`.
- Chuỗi giao diện: `src/i18n/ui.ts` (thêm key vào cả `en` và `vi`).
- Màu dùng token CSS (`bg-bg`, `bg-surface`, `text-muted`, `text-accent`, `border-border`...) định nghĩa ở `src/styles/global.css`; dark mode qua `data-theme="dark"` trên `<html>`. Không hard-code màu.
- Link ra ngoài site luôn mở tab mới: `target="_blank" rel="noopener noreferrer"` + `<span class="sr-only"> {t("a11y.newTab")}</span>` (link chỉ có icon thì ghi vào `aria-label`). Link dạng chữ thêm class `ext` để hiện ↗, trừ link công ty trong mục kinh nghiệm và dòng "Currently" (công ty hiển thị màu `text-accent`, vai trò màu chữ chính, không ↗). Link trong Markdown được plugin `externalLinks` (Sätteri, trong `astro.config.mjs`) tự xử lý. Link nội bộ, `mailto:`, `tel:`, nút tải CV giữ cùng tab.
- Bảo mật: CSP do Astro tạo dạng `<meta>` (`security.csp` trong `astro.config.mjs`): script chỉ từ `'self'` hoặc theo hash. Script chọn theme nội tuyến nằm trong `src/lib/theme-init.mjs`, hash của nó được tính trong `astro.config.mjs`. Không thêm `<script is:inline>` mới (Astro không tự hash loại này); nếu bắt buộc phải thêm thì làm giống `theme-init.mjs`. `style-src` có `'unsafe-inline'` vì Shiki dùng style nội tuyến. Header còn lại (HSTS, frame-ancestors, Permissions-Policy, cache `/_astro/`) ở `public/_headers`. Kiểm thử header bằng `npx wrangler pages dev dist` (`astro preview` không áp `_headers`).
- Icon: `src/components/Icon.astro` (SVG inline, không dùng thư viện icon).
- Chuyển động: chỉ dùng CSS, nằm ở mục "Chuyển động" cuối `global.css` (không thêm JS, CSP không đổi), theo quy tắc chuyển động của plugin osaf (`ui-quality.md`, UQ-M): chỉ animate `transform`/`opacity`, phản hồi khi rê chuột ≤ 200ms, không hiệu ứng nào quá 400ms (trừ hiệu ứng gắn với vị trí cuộn). Cuộn có hiệu ứng chỉ ở trang giới thiệu (trang chủ, Experience, Projects); trang Knowledge giữ yên để tra cứu, chỉ có thanh tiến độ đọc. Class dùng lại: `.reveal`/`.reveal-zoom` (hiện khi cuộn tới), `.stagger-grid` (card cột chẵn hiện trễ một nhịp), `.grow-on-view`, `.stagger` (hero khi tải trang), `.hero-scroll` + `.hero-content`/`.hero-grid` (hero mờ dần, lưới parallax), `.timeline-draw` + `.timeline-dot` (vạch timeline chạy theo cuộn, chấm bật ra), `.card-lift` (bóng ở lớp giả `::before`, chỉ đổi opacity), `.nav-link`. Chuyển trang bằng cross-document view transition; tiêu đề dự án/ghi chú "bay" từ danh sách sang trang chi tiết nhờ `view-transition-name: pj-<slug>` / `kb-<slug>` kèm `view-transition-class: morph` (tên phải duy nhất trong một trang, trùng là Chrome bỏ cả hiệu ứng). Hiệu ứng theo cuộn phải viết bằng longhand (`animation-name`, `animation-timeline`…): Lightning CSS gộp shorthand thành `animation: … view()` và Chrome bỏ qua cả khai báo. Phần tử nằm trong khung `overflow-hidden` thì dùng timeline có tên (`view-timeline-name`) đặt trên khung. Mọi hiệu ứng tắt khi `prefers-reduced-motion: reduce`; trình duyệt không hỗ trợ thì nội dung vẫn hiện bình thường.
- Import alias `@/` = `src/`.

## Lưu ý môi trường

- Node **24** (`.nvmrc`, CI dùng cùng bản). Astro ghim **7.4.12**, `@astrojs/markdown-satteri` ghim đúng bản Astro dùng (hiện 0.4.10) để không có hai bản song song; nâng Astro thì nâng cả gói này. Trên Fedora, Node 24 là gói `nodejs24`; nếu `node -v` vẫn ra 22 thì lệnh `node` mặc định chưa được chuyển (`node-24`/`npm-24` vẫn dùng được).
- Khi deploy, đặt biến môi trường `SITE_URL` (VD: `https://example.pages.dev`) để canonical, hreflang, sitemap, robots dùng đúng domain.
