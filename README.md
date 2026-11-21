# hth-portfolio

Portfolio của Hoàng Thái Huy — site tĩnh song ngữ (English / Tiếng Việt), nội dung viết bằng Markdown.

**Stack:** Astro 7 · Tailwind CSS 4 · TypeScript · Content Collections · deploy tĩnh (Cloudflare Pages / Vercel / GitHub Pages)

## Chạy thử

Cần Node.js ≥ 22.12 (khuyến nghị ≥ 22.23.4, xem `.nvmrc`).

```bash
npm install
npm run dev        # http://localhost:4321
npm run build      # kiểm lỗi + build ra dist/
npm run preview    # xem bản build
```

## Trang

| Đường dẫn | Nội dung |
|---|---|
| `/` · `/vi` | Giới thiệu, dự án tiêu biểu, kinh nghiệm gần đây, kỹ năng, liên hệ |
| `/experience` | Timeline kinh nghiệm, học vấn, chứng chỉ, giải thưởng |
| `/projects` | Tất cả dự án, lọc theo trạng thái và công nghệ |
| `/projects/<slug>` | Chi tiết dự án |
| `/roadmap` | Dự án đang làm / dự định làm, kèm checklist và % tiến độ |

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

### Thêm kinh nghiệm

Tạo `src/content/experience/<cong-ty>.md` (field: `title`, `company`, `start`, `end`, `type`, `location`, `tags`, `summary` + gạch đầu dòng ở thân bài). Bỏ trống `end` nếu đang làm.

### Hồ sơ, kỹ năng, học vấn, chứng chỉ

Sửa `src/content/profile/profile.md` (và `vi/profile.md`).

- Muốn có nút **Tải CV**: đặt file vào `public/cv.pdf` rồi bỏ comment dòng `cv: /cv.pdf`.
- `openToWork: true` để hiện dòng "Open to opportunities".

### Bản nháp

`draft: true` → chỉ hiện khi chạy `npm run dev`, bị ẩn khi build. Có sẵn 3 dự án gợi ý (homelab, Ceph, Kubernetes) ở dạng nháp: sửa cho đúng kế hoạch rồi đặt `draft: false`, hoặc xoá file.

## Deploy (Cloudflare Pages)

1. Đẩy repo lên GitHub.
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → kết nối repo.
3. Build command: `npm run build` · Output directory: `dist`.
4. Environment variables: `SITE_URL` = domain của site (VD `https://hth-portfolio.pages.dev`), `NODE_VERSION` = `22`.
5. Mỗi lần push lên nhánh chính, site tự build lại.

Vercel / Netlify làm tương tự (framework preset: Astro).
