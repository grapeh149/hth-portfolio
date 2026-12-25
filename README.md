# hth-portfolio

Portfolio của Hoàng Thái Huy — site tĩnh song ngữ (English / Tiếng Việt), nội dung viết bằng Markdown.

**Stack:** Astro 7 · Tailwind CSS 4 · TypeScript · Content Collections · deploy tĩnh (Cloudflare Pages / Vercel / GitHub Pages)

## Chạy thử

Cần Node.js 24 (xem `.nvmrc`). Fedora: `sudo dnf install nodejs24`, rồi chuyển `node` mặc định sang bản 24 (xem phần cuối CLAUDE.md).

```bash
npm install
npm run dev        # http://localhost:4321
npm run build      # kiểm lỗi + build ra dist/
npm run preview    # xem bản build
```

## Trang

| Đường dẫn | Nội dung |
|---|---|
| `/` · `/vi` | Giới thiệu, kinh nghiệm gần đây, dự án tiêu biểu, học vấn / chứng chỉ / giải thưởng, liên hệ |
| `/experience` | Timeline kinh nghiệm và kỹ năng |
| `/projects` | Tất cả dự án, lọc theo trạng thái và công nghệ |
| `/projects/<slug>` | Chi tiết dự án |
| `/now` | Đang làm gì, đang học gì lúc này (sửa `src/content/now/now.md`, đổi `updated`) |
| `/knowledge` | Ghi chú kiến thức theo chủ đề; tìm toàn văn tới từng mục trong bài (gõ không dấu cũng được, phím `/` để tìm) |
| `/knowledge/<slug>` | Một ghi chú: mục lục, nút Copy cho khối code |

## Sửa nội dung

Mọi nội dung nằm trong `src/content/`. Sửa file `.md` là xong, không cần đụng code.

### Thêm một dự án

1. Tạo `src/content/projects/ten-du-an.md`:

   ```markdown
   ---
   title: Ten du an
   status: planned            # done | in-progress | planned
   start: 2027-01-01
   role: Solo
   tags: [Terraform, AWS]
   summary: Một câu mô tả.
   repo: "https://github.com/grapeh149/..."   # tuỳ chọn
   featured: false            # true = hiện ở trang chủ
   todo:
     - { text: "Bước 1", done: false }
   ---

   ## Problem
   ## Solution
   ## Result
   ```

2. (Tuỳ chọn) Bản tiếng Việt `src/content/projects/vi/ten-du-an.md`, chỉ cần các field chữ:

   ```markdown
   ---
   title: Tên dự án
   summary: Một câu mô tả.
   ---

   ## Vấn đề
   ...
   ```

   Không có bản dịch thì trang tiếng Việt dùng bản tiếng Anh.

3. Đánh dấu một việc đã xong: đổi `done: false` → `done: true` trong `todo` (nhớ sửa cả bản `vi/` nếu có).

### Thêm ghi chú kiến thức (tab Knowledge)

Tạo `src/content/knowledge/ten-ghi-chu.md`:

````markdown
---
title: Docker networking cơ bản
summary: Một hai câu tóm tắt, hiện ở danh sách và thẻ mô tả SEO.
category: containers     # system | networking | containers | cloud | cicd | observability | security | database | other
tags: [Docker, Bridge, iptables]
created: 2026-11-22
updated: 2026-12-01      # tuỳ chọn, có thì hiện "Cập nhật" và dùng để sắp xếp
lang: vi                 # ngôn ngữ bạn viết file này: en (mặc định) hoặc vi
draft: false             # true = chỉ hiện khi chạy npm run dev
---

## Heading cấp 2 và 3 sẽ thành mục lục (từ 3 heading trở lên)

```bash
docker network ls        # khối code có nút Copy
```
````

- Ghi chú hiện ở cả `/knowledge` và `/vi/knowledge`. Viết bằng ngôn ngữ nào cũng được, nhớ đặt `lang` cho đúng. Trang ở ngôn ngữ kia sẽ hiện nhãn "Bài viết bằng tiếng Việt/Anh".
- Muốn có bản dịch tiếng Việt cho ghi chú viết bằng tiếng Anh: tạo `src/content/knowledge/vi/<cùng-tên>.md` với `title`, `summary` và thân bài.
- Thêm chủ đề mới: sửa `src/lib/knowledge-categories.ts` và thêm nhãn `kb.cat.<tên>` (en + vi) trong `src/i18n/ui.ts`.

### Thêm kinh nghiệm

Tạo `src/content/experience/<cong-ty>.md` (field: `title`, `company`, `start`, `end`, `type`, `location`, `tags`, `summary` + gạch đầu dòng ở thân bài). Bỏ trống `end` nếu đang làm.

### Hồ sơ, kỹ năng, học vấn, chứng chỉ

Sửa `src/content/profile/profile.md` (và `vi/profile.md`).

- Nút **Xem CV** mở pop-up ở trang chủ: hiện từng trang CV dạng SVG (`src/assets/cv/`) kèm nút tải file `public/CV_HoangThaiHuy.pdf` (khai báo ở dòng `cv:` trong `profile.md`). Sau khi sửa `CV_full.tex`, chạy lại:

  ```bash
  npm run cv                 # CV_full.tex -> public/CV_HoangThaiHuy.pdf + SVG từng trang trong src/assets/cv/ (giữ số điện thoại)
  HIDE_PHONE=1 npm run cv    # nếu muốn bỏ số điện thoại khỏi bản PDF
  ```

  Cần `xelatex` (TinyTeX/TeX Live). Script làm trên bản sao, không sửa `CV_full.tex`.
- `openToWork: true` để hiện dòng "Open to opportunities".

### Ảnh xem trước khi chia sẻ link

`public/og.png` (1200×630) được tạo từ `scripts/og/og.html`. Đổi tên, vai trò hay headline thì sửa file HTML đó rồi chạy `npm run og` (cần Google Chrome).

### Bản nháp

`draft: true` → chỉ hiện khi chạy `npm run dev`, bị ẩn khi build. Có sẵn 3 dự án gợi ý (homelab, Ceph, Kubernetes) ở dạng nháp: sửa cho đúng kế hoạch rồi đặt `draft: false`, hoặc xoá file.

## Deploy (Cloudflare Pages)

Site chạy ở **https://thaihuyhoang.me** và **https://www.thaihuyhoang.me**, project Cloudflare Pages `hth-portfolio` (production branch `main`). Chỉ GitHub Actions deploy; tự build của Cloudflare (Git integration) phải tắt.

### Tự động: GitHub Actions (`.github/workflows/deploy.yml`)

| Sự kiện | Việc chạy |
|---|---|
| Push lên `main` | `npm ci` → `npm run build` (astro check + build) → deploy production → smoke test `/`, `/vi/`, CV |
| Pull request vào `main` | Chỉ build để kiểm lỗi, không deploy |
| Bấm **Run workflow** trong tab Actions | Deploy production |
| Ngày 1 hằng tháng, 07:17 giờ VN (cron `17 0 1 * *` UTC) | Build + deploy lại để số tháng của công việc đang làm tự tăng |

Push chỉ sửa `README.md`, `CLAUDE.md`, `SPEC.md`, `PORTFOLIO.md` hoặc file `.tex` thì không deploy.

Cần 2 secret ở GitHub → repo → **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN`: Cloudflare → My Profile → API Tokens → Create Custom Token, quyền **Account → Cloudflare Pages → Edit**, chỉ cho tài khoản chứa project.
- `CLOUDFLARE_ACCOUNT_ID`: Account ID của tài khoản đó (Workers & Pages → cột phải, hoặc trong URL dashboard).

CI không build lại CV (không có LaTeX). Sửa `CV_full.tex` thì chạy `npm run cv` trên máy rồi commit cả `public/CV_HoangThaiHuy.pdf` và `src/assets/cv/`.

### Thủ công từ máy

```bash
npx wrangler login     # lần đầu
npm run deploy         # build + upload lên production
```

`deploy:upload` luôn có `--branch main` (production branch của project). Sai tên nhánh thì bản deploy rơi vào Preview; smoke test trong CI sẽ báo lỗi vì site thật không chạy đúng commit (`<meta name="build-sha">`).
