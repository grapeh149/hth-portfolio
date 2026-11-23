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
- Thiết kế ("Dark Tech" kiểu Linear): **dark là mặc định** (`:root` = tối, cũng là giao diện khi tắt JS; `src/lib/theme-init.mjs` chỉ bật sáng khi người xem đã chọn sáng, lưu localStorage; theme sáng là `[data-theme="light"]`, trung tính lạnh). Màu: nền `#0b0c0e`, hai lớp bề mặt chênh ít (`--surface`, `--surface-2`), viền là đường sáng mảnh (`--border` rgba 0.08, `--border-strong` khi hover), một màu nhấn xanh lá `--accent` dùng tiết kiệm; không gradient tím/hồng, không glassmorphism, không đổ bóng (chỉ `--shadow-card` = đường sáng 1px mép trên). Mọi cặp chữ/nền ≥ 4.5:1 (đã tính 72 cặp token dark/light/band-ink: thấp nhất 4.97 là `--progress` trên `--progress-soft` theme sáng; quét DOM toàn site không còn cặp nào dưới 4.5). Chữ: Inter Variable bản **opsz** (`@fontsource-variable/inter/opsz.css`) cho cả tiêu đề (`.display` cho h1, `.title` cho tiêu đề mục/mục danh sách: đậm 600, tracking âm) và thân bài; JetBrains Mono cho metadata (`.eyebrow`, `.meta`); font mới phải có bộ ký tự vietnamese. Thang chữ, khoảng cách là biến CSS ở `:root` (`--text-display/h1/h2/h3/body/small/mono`, `--space-page`, `--space-section`); bo góc qua `@theme` (`--radius-sm/md/lg` = 4/6/8px, không lớn hơn; `rounded-full` chỉ cho chấm tròn và nút tròn). Phân tách bằng đường kẻ mảnh (`.rule`, `divide-y`) và khoảng trắng, **không bọc nội dung trong card**, không chip có nền, không nút dạng viên thuốc. Bố cục gọn (khung `max-w-5xl`): `Section.astro`: hàng tiêu đề (số mục mono + tiêu đề `.title`) nối với link phụ bên phải bằng một đường kẻ mảnh (ẩn trên màn hẹp); các mục tách nhau bằng khoảng trắng, không kẻ ngang trên đầu mục; `PageHeader.astro` cho đầu trang danh sách; trang chủ: hero (vai trò + nơi ở, tên, câu giới thiệu cỡ lớn, đang làm gì; email và CV chung một hàng, dưới là GitHub/LinkedIn/điện thoại; cột phải chỉ có Focus areas đánh số, kẻ dọc trái; nền lưới chấm `.hero-bg`) → About (đoạn đầu là câu dẫn cỡ lớn, các đoạn sau chia hai cột: `.about-cols`) → Experience (timeline `.exp-timeline`: đường dọc giữa cột ngày và nội dung, chấm mốc, vị trí hiện tại màu nhấn) → Projects (lưới Bento 4 dự án `featured`: ô đầu `ProjectCard variant="feature"` chiếm 7/12 cột và cao bằng 3 ô `variant="tile"`, chữ dồn xuống đáy, lưới kẻ mờ; cả ô bấm được, `.bento-cell:has(a:focus-visible)` viền màu nhấn; hover nhấc 2px và đổi opacity của lớp `::after`; trang Projects vẫn dùng `variant="row"` mặc định) → Education → Get in touch (dải màu mực `.band-ink`, footer nối liền); nhãn trạng thái dự án chỉ hiện khi chưa xong (`done` thì không lặp nhãn); tag là chữ sans nhỏ, mono chỉ dùng cho ngày tháng và nhãn; danh sách là hàng (`ExperienceItem` có cột ngày bên trái, `ProjectCard` là hàng `.entry` cả hàng bấm được, nền nhạt + mũi tên chạy khi rê chuột). Nút: `.btn` viền mảnh bo nhỏ, `.btn-primary` nền mực; link phụ `.link-arrow` (mũi tên chạy), quay lại `.link-back`; nút lọc `.filter-btn` là tab chữ mono gạch chân. Màu nhấn xanh lá chỉ dùng cho điểm nhấn (công ty, số mục, trạng thái, hover).
- Màu dùng token CSS (`bg-bg`, `bg-surface`, `text-muted`, `text-accent`, `border-border`...) định nghĩa ở `src/styles/global.css`; dark mode qua `data-theme="dark"` trên `<html>`. Không hard-code màu.
- Link ra ngoài site luôn mở tab mới: `target="_blank" rel="noopener noreferrer"` + `<span class="sr-only"> {t("a11y.newTab")}</span>` (link chỉ có icon thì ghi vào `aria-label`). Link dạng chữ thêm class `ext` để hiện ↗, trừ link công ty trong mục kinh nghiệm và dòng "Currently" (công ty hiển thị màu `text-accent`, vai trò màu chữ chính, không ↗). Link trong Markdown được plugin `externalLinks` (Sätteri, trong `astro.config.mjs`) tự xử lý. Link nội bộ, `mailto:`, `tel:`, nút tải CV giữ cùng tab.
- Bảo mật: CSP do Astro tạo dạng `<meta>` (`security.csp` trong `astro.config.mjs`): script chỉ từ `'self'` hoặc theo hash. Script nội tuyến duy nhất trong `<head>` là `src/lib/theme-init.mjs` (chọn theme, gắn class `js`), hash được tính trong `astro.config.mjs`. Không thêm `<script is:inline>` mới (Astro không tự hash loại này); nếu bắt buộc phải thêm thì làm giống file đó. Speculation Rules là script nội tuyến thứ hai, tự viết ở `src/lib/speculation-rules.mjs` (làm giống `theme-init.mjs`: BaseLayout chèn nguyên văn, `astro.config.mjs` tính hash): chỉ tải trước khi **nhấn chuột xuống** (`conservative`: prefetch + prerender), **không tải trước khi rê chuột**; chỉ áp cho đường dẫn trong site kết thúc bằng `/`, bỏ `[download]`, `[target=_blank]`. `prefetch`/`clientPrerender` của Astro tắt hẳn. Lý do: lúc lăn chuột qua danh sách, con trỏ đứng yên nhưng link trôi qua bên dưới, nên rê chuột = kích hoạt liên tục. Prerender khi rê: 6 lần mở/huỷ trong 8 giây (trace 2026-11-24). Prefetch khi rê: 48 request trong 14 giây; có extension chặn quảng cáo thì luồng chính của Chrome bị chiếm ~100ms từng cặp, cuộn trễ tới 123ms. Đã kiểm với chủ site: cửa sổ Khách (không extension) hết khựng; bản không prefetch khi rê cũng hết khựng. Đừng bật lại `moderate`. Lưu ý khi đo: Chrome tắt prerender khi bị điều khiển qua CDP (`PrerenderingDisabledByDevTools`), nên script headless chỉ đo được prefetch. `style-src` có `'unsafe-inline'` vì Shiki dùng style nội tuyến. Header còn lại (HSTS, frame-ancestors, Permissions-Policy, cache `/_astro/`) ở `public/_headers`. Kiểm thử header bằng `npx wrangler pages dev dist` (`astro preview` không áp `_headers`).
- Icon: `src/components/Icon.astro` (SVG inline, không dùng thư viện icon).
- Chuyển động: theo skill `design-taste-frontend` (`~/.agents/skills/design-taste-frontend/references/motion.md`), CSS ở mục "Chuyển động" giữa `global.css`; JS chỉ có phần đổi theme trong `Header.astro` (Astro bundle, tự hash CSP). Chỉ hai lớp: (1) hero vào **một lần** lúc tải (`.hero-in`: mờ dần lên 12px, 520ms, `--m-ease-enter`, trễ qua `--d`), chỉ badge, vai trò, địa điểm, nút, Focus; tên và câu giới thiệu (ứng viên LCP) đứng yên; (2) lớp rê chuột/nhấn, chỉ cho chuột `(hover: hover) and (pointer: fine)`, bàn phím có cùng trạng thái qua `:focus-visible`/`:has(a:focus-visible)`: thẻ có link (`.entry`, `.bento-cell`) nhấc 2px + lớp nền/viền giả đổi opacity, mũi tên trượt 3px, `.btn` bước lên 1px và khi nhấn lún 1px + scale .985, gạch chân `.nav-link`/`.filter-btn` vẽ ra; nhịp là biến ở đầu mục "Chuyển động": `--m-in` 150ms, `--m-out` 120ms, `--m-press` 90ms, `--m-card` 180ms (thẻ nhấc), `--m-panel` 200ms (nút lên đầu trang, hoà mờ đổi theme), easing `--m-ease` (giảm tốc, không nảy); `@theme` trỏ `--default-transition-duration/-timing-function` về đây nên `transition-colors`/`transition-opacity` của Tailwind cũng dùng chung nhịp. Không viết số ms/cubic-bezier trực tiếp trong component. **Khi cuộn không có gì chuyển động** (cuộn là cuộn gốc của trình duyệt; đã thử Lenis ngày 2026-11-24 rồi gỡ, vì cảm giác giật thật ra do prerender khi rê chuột, xem mục Bảo mật/Speculation Rules): đã bỏ hẳn hiện dần khi cuộn tới (`data-reveal`, `Reveal.astro`), parallax, vạch timeline; ngoại lệ duy nhất là thanh tiến độ đọc 2px ở trang ghi chú. Chỉ animate `opacity`/`transform` (`translate`/`scale`), không animate `box-shadow`/`filter`/kích thước, không `backdrop-filter`, không xoay; chấm "Currently" nhấp nháy 3 lần rồi đứng yên. Vòng focus: 2px `--accent`, lệch 2px (`:focus-visible` trong `@layer base`); muốn đổi chỗ vẽ vòng thì dùng `outline-color: transparent`, không `outline: none`. **Không có hiệu ứng khi chuyển trang** (trang mới hiện ngay nhờ Speculation Rules: prefetch khi rê chuột, prerender khi nhấn). Đã thử `<ClientRouter />` (fade 160ms, chỉ opacity) ngày 2026-11-23 và gỡ: CPU 4x có frame 91–151ms giữa lúc fade (lúc đổi DOM/chụp trang mới), và ClientRouter nạp script `data:` bị CSP chặn; chuyển trang tức thì hiện tại: click → frame trang mới 64–118ms, không frame dở dang. Đừng thử lại nếu chưa có cách đo tốt hơn; chỉ đổi theme dùng `document.startViewTransition` (lớp mới mờ dần phủ lên lớp cũ đứng yên). Link nội bộ luôn có `/` cuối (`localePath` tự thêm): thiếu thì Cloudflare Pages trả 308. Mọi hiệu ứng tắt khi `prefers-reduced-motion: reduce`.
- Đọc và chạm: trang chi tiết dự án và ghi chú Knowledge dùng cột đọc `.reading` (68ch, 16px điện thoại / 17px từ `sm`, line-height 1.7) với cột phải 16rem dính (`lg:sticky top-24`): dự án có khối metadata (trạng thái, vai trò, thời gian, điểm, stack, repo/demo) + mục lục khi ≥ 3 heading; mục lục ẩn trên màn hẹp. Ảnh cover có `aspect-[16/9]` để không CLS. Khối code: Shiki `github-light-default` / `github-dark-default` (mọi màu token ≥ 4.5:1), theme tối áp cả khi tắt JS. Điện thoại (< `sm`): mọi link/nút ngoài câu văn có vùng chạm ≥ 40px: header/footer/link liên hệ 44px (`h-11`/`size-11`/`min-h-11` rồi `sm:` thu lại), `.btn` và select `min-h-10`, `.filter-btn` `py-3` + `min-w-10`, `.link-back` padding + margin âm; link chữ đứng riêng thêm class `.hit` (lớp `::before` trong suốt nới vùng bấm, không đổi bố cục), `.nav-link`, nút Copy, link là phần tử duy nhất trong `li`/`td` của prose cũng nới bằng `::before`. Header dính: `html` có `scroll-padding-top` (6.5rem điện thoại, 5rem từ `sm`) để focus bàn phím và nhảy anchor không nằm dưới header; heading chỉ thêm `scroll-margin-top: 1rem`. Mép trái/phải của mọi `.container-page` (cả footer) thẳng với header: nút lên đầu trang tự ẩn khi footer hiện ra (IntersectionObserver) thay vì để footer chừa lề phải; khổ hẹp nhất phải kiểm là 320px (grid một cột dùng `grid-cols-1` để phần tử con co được).
- Không dùng `content-visibility: auto` (đã thử cho khối code/bảng): chiều cao tạm làm mục lục, link anchor, kết quả tìm kiếm dừng lệch hàng trăm px. Bỏ nó thì bài dài nhất chỉ chậm thêm ~16–32ms FCP ở CPU chậm, 0 long task.
- Core Web Vitals: thứ chỉ chạy được khi có JS (thanh lọc, ô tìm kiếm) dùng class `js-only` (hiện ngay nhờ class `js` mà `theme-init.mjs` gắn lên `<html>`), không dùng `hidden` rồi để script gỡ: chèn sau lần vẽ đầu làm xô trang (CLS). Font cho phần nhìn thấy đầu tiên được preload trong `BaseLayout.astro` (Inter opsz + JetBrains Mono latin, thêm bộ vietnamese ở trang `vi`); preload phải trỏ đúng file woff2 mà CSS dùng. Phần tử LCP (hero) không animate.
- Import alias `@/` = `src/`.

## Lưu ý môi trường

- Node **24** (`.nvmrc`, CI dùng cùng bản). Astro ghim **7.4.12**, `@astrojs/markdown-satteri` ghim đúng bản Astro dùng (hiện 0.4.10) để không có hai bản song song; nâng Astro thì nâng cả gói này. Trên Fedora, Node 24 là gói `nodejs24`; nếu `node -v` vẫn ra 22 thì lệnh `node` mặc định chưa được chuyển (`node-24`/`npm-24` vẫn dùng được).
- Khi deploy, đặt biến môi trường `SITE_URL` (VD: `https://example.pages.dev`) để canonical, hreflang, sitemap, robots dùng đúng domain.

# Portfolio Stack & Architecture Rules

## Core Stack
- **Framework:** Astro (static-first output, zero client JS by default)
- **Language:** Strict TypeScript (`interface Props` in every `.astro` frontmatter)
- **Styling:** Tailwind CSS (CSS-first `@theme` tokens if v4, or utility classes + CSS custom properties; avoid inline styles)

## Portfolio Architecture
- **Case Studies & Projects:** Store all projects and writing in `src/content/` using Astro Content Collections with strict Zod schemas in `src/content.config.ts`.
- **Navigation & Motion:** Use Astro's built-in `<ClientRouter />` (View Transitions) and CSS keyframe/scroll animations instead of heavy JS animation libraries.
- **Interactivity:** Keep components pure `.astro`. Only add `<script>` tags or UI islands for small stateful widgets (e.g., theme toggle, project category filter, mobile menu).
- **Assets:** Always use `astro:assets` (`<Image />` / `<Picture />`) for project screenshots and hero portraits to guarantee responsive sizing and Lighthouse 100 performance.

## Design Direction
- When invoking `design-taste-frontend`, adapt all generated HTML/CSS into modular `.astro` components (`Hero.astro`, `ProjectCard.astro`, `CaseStudyLayout.astro`) rather than single-file HTML dumps.
- Prioritize strong editorial typography, generous whitespace, asymmetric or bento project grids, and accessible contrast (`prefers-reduced-motion` respected).
