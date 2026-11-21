# SPEC — Dựng site portfolio

> File này dành cho Claude Code. Đọc file này + `PORTFOLIO.md` rồi dựng project theo đúng spec.

> **Trạng thái (2026-11-21): đã dựng xong.** Quy ước hiện hành nằm ở `CLAUDE.md` và `README.md`. Những điểm khác so với spec bên dưới:
> - Astro **7.4.1** (thay vì 5), dùng **npm** (máy chưa có pnpm), Zod 4 import từ `astro/zod`.
> - Song ngữ **en (mặc định) + vi**: bản dịch nằm ở thư mục con `vi/` của từng collection, chỉ chứa field chữ, thiếu thì lấy tiếng Anh.
> - Học vấn, chứng chỉ, giải thưởng gộp vào `profile.md` thay vì collection `education` riêng. Chưa làm mục `notes/`.
> - Icon là SVG inline (`src/components/Icon.astro`) thay vì `astro-icon`.
> - Logic trang nằm ở `src/views/`, `src/pages/` chỉ là lớp mỏng cho từng ngôn ngữ.

## 1. Mục tiêu

- Site tĩnh giới thiệu bản thân, kinh nghiệm, dự án (đã xong / đang làm / dự định).
- **Sửa nội dung = sửa file Markdown**, không phải động vào code.
- Nhanh, SEO tốt, responsive, có dark mode, deploy miễn phí.

## 2. Stack

| Thành phần | Lựa chọn | Lý do |
|---|---|---|
| Framework | **Astro 5** | Sinh HTML tĩnh, gần như 0 JS, hỗ trợ Markdown sẵn |
| Nội dung | **Astro Content Collections** (Markdown/MDX + schema Zod) | Mỗi dự án/kinh nghiệm là 1 file `.md`, frontmatter sai sẽ báo lỗi lúc build |
| Ngôn ngữ | TypeScript | Kiểm kiểu cho schema và component |
| CSS | **Tailwind CSS v4** + `@tailwindcss/typography` | Style nhanh, `prose` cho phần thân Markdown |
| Icon | `astro-icon` (bộ Lucide / Simple Icons) | |
| Package manager | pnpm | |
| Deploy | **Cloudflare Pages** hoặc Vercel (hoặc GitHub Pages qua Actions) | Miễn phí, tự build khi push |
| Chất lượng | Prettier + `prettier-plugin-astro`, `astro check` | |

Không dùng database, không CMS. (Nếu sau này muốn sửa qua giao diện web: thêm Decap CMS / Keystatic trỏ vào cùng thư mục `src/content`.)

## 3. Cấu trúc thư mục

```
hth-portfolio/
├── PORTFOLIO.md              # nội dung gốc (nháp), dùng để sinh các file content
├── SPEC.md                   # file này
├── CLAUDE.md                 # quy ước cho Claude Code (tạo ở bước dựng)
├── astro.config.mjs
├── package.json
├── tsconfig.json
├── public/
│   ├── images/projects/      # ảnh dự án: <slug>-cover.png
│   ├── avatar.jpg
│   └── cv.pdf                # tuỳ chọn
└── src/
    ├── content.config.ts     # định nghĩa collection + schema
    ├── content/
    │   ├── profile/
    │   │   └── profile.md    # giới thiệu, liên hệ, kỹ năng
    │   ├── experience/
    │   │   └── 2024-cong-ty-a.md
    │   ├── projects/
    │   │   ├── du-an-a.md
    │   │   └── du-an-b.md
    │   ├── education/
    │   │   └── dai-hoc-x.md
    │   └── notes/            # blog, tuỳ chọn
    ├── components/
    │   ├── Header.astro
    │   ├── Footer.astro
    │   ├── ThemeToggle.astro
    │   ├── ExperienceItem.astro
    │   ├── ProjectCard.astro
    │   ├── StatusBadge.astro   # done / in-progress / planned
    │   ├── TagList.astro
    │   └── SkillGrid.astro
    ├── layouts/
    │   └── BaseLayout.astro    # <head>, SEO meta, OG, header/footer
    ├── pages/
    │   ├── index.astro         # hero + dự án nổi bật + kinh nghiệm gần nhất
    │   ├── experience.astro    # timeline kinh nghiệm + học vấn
    │   ├── projects/
    │   │   ├── index.astro     # lọc theo trạng thái / tag
    │   │   └── [slug].astro    # chi tiết dự án
    │   ├── roadmap.astro       # dự án planned + in-progress, checklist việc cần làm
    │   ├── notes/              # tuỳ chọn
    │   └── 404.astro
    ├── lib/
    │   └── sort.ts             # sắp xếp theo ngày, lọc draft
    └── styles/
        └── global.css
```

## 4. Schema frontmatter

### `experience/*.md`

```yaml
---
title: "Backend Engineer"
company: "Công ty A"
companyUrl: "https://..."     # tuỳ chọn
type: "full-time"             # full-time | part-time | freelance | internship
location: "Remote — Hà Nội"
start: 2023-03-01
end: 2024-12-01               # bỏ trống = Hiện tại
tags: ["Go", "PostgreSQL", "Kubernetes"]
summary: "1–2 câu mô tả vai trò"
draft: false
---
- Đóng góp chính (thân bài Markdown)
```

### `projects/*.md`

```yaml
---
title: "Tên dự án"
status: "in-progress"         # done | in-progress | planned
start: 2025-06-01
end:                          # tuỳ chọn
role: "Cá nhân"
tags: ["Astro", "TypeScript"]
summary: "1 câu mô tả"
repo: "https://github.com/..." # tuỳ chọn
demo: "https://..."            # tuỳ chọn
cover: "/images/projects/ten-du-an-cover.png"  # tuỳ chọn
featured: true
todo:                          # việc cần làm, hiện ở /roadmap
  - { text: "Viết test", done: false }
  - { text: "Deploy", done: true }
draft: false
---
## Vấn đề
## Giải pháp
## Kết quả
```

### `profile/profile.md`

```yaml
---
name: "Họ tên"
role: "Software Engineer"
location: "Hà Nội, Việt Nam"
avatar: "/avatar.jpg"
email: "..."                   # email công khai, có thể để trống
links:
  - { label: "GitHub", url: "https://github.com/..." , icon: "simple-icons:github" }
  - { label: "LinkedIn", url: "https://linkedin.com/in/...", icon: "simple-icons:linkedin" }
skills:
  - { group: "Ngôn ngữ", items: ["TypeScript", "Python"] }
  - { group: "DevOps", items: ["Docker", "CI/CD"] }
cv: "/cv.pdf"                  # tuỳ chọn
---
Đoạn giới thiệu (thân bài).
```

### `education/*.md`

```yaml
---
school: "Đại học X"
degree: "Kỹ sư CNTT"           # hoặc tên chứng chỉ
kind: "degree"                 # degree | certificate
start: 2018-09-01
end: 2022-06-01
url: ""                        # link xác minh chứng chỉ
---
```

Tất cả schema định nghĩa bằng Zod trong `src/content.config.ts` (dùng `glob` loader). Ngày dùng `z.coerce.date()`. `draft: true` thì không hiện khi build production.

## 5. Hành vi trang

- **Trang chủ:** hero (tên, vai trò, tóm tắt, link), 3–4 dự án `featured`, 2 kinh nghiệm gần nhất, nút xem tất cả.
- **/experience:** timeline dọc, mới nhất trên cùng, hiển thị khoảng thời gian dạng `03/2023 – Hiện tại · 1 năm 9 tháng`.
- **/projects:** lưới card, lọc theo `status` và `tags` (lọc phía client, JS nhỏ hoặc query string).
- **/projects/[slug]:** ảnh cover, badge trạng thái, tags, link repo/demo, thân Markdown.
- **/roadmap:** dự án `planned` và `in-progress`, hiện checklist `todo` và thanh % hoàn thành.
- Dark mode theo hệ thống + nút chuyển, lưu lựa chọn trong `localStorage`.
- SEO: `<title>`, description, Open Graph, `sitemap` (`@astrojs/sitemap`), `robots.txt`.
- Ngôn ngữ giao diện: tiếng Việt (để sẵn chỗ thêm i18n sau nếu cần).

## 6. Các bước cho Claude Code

1. Khởi tạo Astro (template minimal, TypeScript strict) bằng pnpm, thêm Tailwind v4, typography, sitemap, astro-icon, Prettier.
2. Viết `src/content.config.ts` theo mục 4.
3. **Chuyển nội dung từ `PORTFOLIO.md` thành các file trong `src/content/`** (mỗi kinh nghiệm/dự án một file, slug kebab-case không dấu). Chỗ còn `<...>` thì giữ làm placeholder và đặt `draft: true`.
4. Dựng layout, component, các trang theo mục 3 và 5.
5. Tạo `CLAUDE.md` ghi: lệnh `pnpm dev / build / check`, quy ước thêm dự án mới, đường dẫn ảnh.
6. Tạo `README.md` hướng dẫn: thêm/sửa kinh nghiệm, dự án; deploy.
7. Chạy `pnpm astro check` và `pnpm build`, sửa đến khi sạch lỗi.
8. Khởi tạo git, tạo `.gitignore` (không commit `node_modules`, `dist`, `.env`).

## 7. Tiêu chí hoàn thành

- `pnpm build` thành công, không lỗi `astro check`.
- Thêm 1 file mới vào `src/content/projects/` là tự xuất hiện trên site, không sửa code.
- Lighthouse ≥ 95 cho Performance / Accessibility / SEO.
- Hiển thị tốt ở chiều rộng 360px.
