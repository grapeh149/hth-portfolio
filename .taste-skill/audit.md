# Kiểm định theo skill design-taste-frontend (2.5.1), 2026-11-23

Skill được dùng như **bộ kiểm**: giữ thiết kế Dark Tech đã chốt (bước 1–2) và các quyết định của chủ site, áp những
luật hợp lý của skill, chạy script của skill trên bản build. Lệnh (chạy từng cái, profile Chrome trong thư mục tạm):

```bash
SK=~/.agents/skills/design-taste-frontend
node $SK/scripts/perf.mjs dist/projects/pmax-ci-cd-self-hosted-runners/index.html --root dist --profile /tmp/taste-prof/perf
node $SK/scripts/consistency.mjs dist/index.html --root dist --quick --widths 1440,390 --profile /tmp/taste-prof/cons --page service
```

`assets/layout/check.mjs` lỗi trên trang không dựng bằng bộ kit của skill (`TypeError: r.sections is not iterable`), nên không dùng.

## Đã sửa theo kết quả kiểm

| Check | Vấn đề | Sửa |
|---|---|---|
| scroll-reveal (luật "Never") | khối/hàng hiện dần khi cuộn | bỏ `data-reveal`, `Reveal.astro`, chữ tiêu đề hiện từng từ, vạch dài ra |
| off-viewport | trang chủ tràn ngang 36px ở 320px (khối Get in touch) | `grid-cols-1` cho grid một cột |
| focus-ring | `outline: none` không có gì thay | dùng `outline-color: transparent`, vòng vẽ quanh cả thẻ; ô tìm kiếm dùng vòng mặc định |
| tap-size | link menu, nút theme/ngôn ngữ, icon footer, link liên hệ, Back cao 17–32px trên điện thoại | ≥ 44px dưới `sm` |
| text-contrast | chú thích code 3.05:1 (`github-dark`); dấu "·" mờ 2.3–2.8:1 | `github-dark-default` (6.15:1); bỏ opacity, `aria-hidden` |
| motion tokens | lò xo có vượt mốc (bounce), 460ms | `--m-in` 150 / `--m-out` 120 / `--m-press` 90ms, easing giảm tốc; thẻ nhấc 2px, mũi tên 3px, nút bước 1px, nhấn lún 1px + .985 |

perf.mjs trên trang dự án: 0 FAIL, 0 WARN (170 KiB, CLS 0, không long task).

## Bỏ qua có lý do (luật của skill xung đột với quyết định của chủ site hoặc là báo nhầm)

| Check | Lý do |
|---|---|
| one-section, section-height, hero-screen, hero-fill, screen-short | site chọn bố cục gọn, cô đọng thông tin; skill đòi mỗi màn một mục |
| container-edges | khung `max-w-5xl` gọn (lề 200px+ ở 1440) là quyết định thiết kế; chênh trái/phải 15px là thanh cuộn |
| no-visual, card-visual, effect-kind, moment-none, cta | portfolio kỹ thuật, không ảnh, không "moment" WebGL; trang chi tiết không cần CTA |
| phone-number | số điện thoại thật, chủ site muốn công khai (skill đòi số `.example`) |
| text-contrast 7:1 cho thân bài | site theo WCAG AA ≥ 4.5:1 (thấp nhất 5.19); skill đòi 7:1 |
| heading-scale | `h2.eyebrow` (Focus areas, Certifications, More on…) là nhãn nhỏ có ngữ nghĩa heading |
| focus-visible "cannot see" trên phần tử dưới màn hình | `scroll-behavior: smooth`: Chrome cuộn mượt tới phần tử được focus, bộ kiểm đo sau 60ms khi chưa cuộn xong; người dùng thấy vòng focus sau khi cuộn |
| placeholder, spill, cut-text, overlap-text trong bài Knowledge | `{{.State.ExitCode}}` là cú pháp Go template; inline code xuống dòng; khối `pre` cuộn ngang; nút Copy (CodeCopy, ngoài phạm vi) |
| nav-covers | nút "lên đầu trang" 40px ở góc; footer đã chừa chỗ |
| card-family, off-grid, split-pair, pinned, nav-family | cột Focus kẻ trái, chấm trạng thái, cột phải dính là chủ ý thiết kế |
