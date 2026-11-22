---
title: Deploy lên Cloudflare Pages bằng GitHub Actions
summary: Pipeline của chính trang này, và hai lỗi làm tôi mất thời gian. Một là sai quyền của token, hai là deploy nhầm nhánh.
---

## Cách dựng

Project Pages dùng **Direct Upload**: Cloudflare không build gì cả. GitHub Actions build site rồi dùng Wrangler upload thư mục `dist/`.

- Push lên `main`: `npm ci` → `npm run build` → deploy production → smoke test.
- Pull request: chỉ build, để code lỗi không lọt vào `main` mà không ai biết.

Bước deploy:

```yaml
- name: Deploy to Cloudflare Pages
  run: npx wrangler pages deploy dist --project-name hth-portfolio --branch main
  env:
    CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
    CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

## Lỗi 1: token chỉ có quyền đọc

Deploy thất bại với lỗi:

```text
A request to the Cloudflare API (/accounts/***/pages/projects/hth-portfolio/upload-token) failed.
Authentication error [code: 10000]
```

Token của tôi có **Cloudflare Pages: Read**, cộng thêm hai quyền không liên quan (*Account Custom Pages* và *Access: Custom Pages*). Gõ "Pages" vào ô chọn quyền là ra cả ba mục, và ô cuối mặc định là `Read`.

Thứ deploy thực sự cần chỉ là một dòng: **Account → Cloudflare Pages → Edit**, giới hạn trong tài khoản chứa project.

Hai chỗ dễ gây hiểu nhầm:

- Wrangler in ra *Super Administrator - All Privileges*. Đó là vai trò của tôi trong tài khoản, không phải quyền của token.
- Cloudflare trả mã `10000` cho cả token sai lẫn token đúng nhưng thiếu quyền. Xem trang tóm tắt của token là cách nhanh nhất để biết là trường hợp nào.

## Lỗi 2: deploy rơi vào Preview

Mỗi project Pages có một **production branch**, chọn lúc tạo project. Wrangler gợi ý tên `production`. Nếu không có `--branch`, Wrangler lấy tên nhánh git hiện tại. Repo đang ở `main` nên mọi lần deploy đều thành bản preview (alias `main.<project>.pages.dev`), còn site thật không đổi.

Cách sửa là luôn truyền `--branch <production-branch>` và kiểm tra bản deploy đã đi đâu:

```bash
npx wrangler pages deployment list --project-name hth-portfolio
# Cột Environment phải là Production
```

Hôm sau, trong lúc thêm `www`, project được nối với GitHub. Việc đó đổi production branch thành `main` và bật chế độ Cloudflare tự build mỗi lần push, và bản build đầu tiên của nó trả 404 cho mọi trang. Một site mà có hai đường deploy là thừa một: tôi tắt phần tự build của Cloudflare, giữ GitHub Actions, và đổi lệnh deploy sang `--branch main`.

## Kiểm tra phiên bản, không chỉ mã trạng thái

Smoke test ban đầu chỉ kiểm site thật trả `200`. Khi bản deploy rơi vào Preview thì site cũ vẫn trả `200`, nên CI vẫn xanh dù chẳng có gì thay đổi.

Giờ mỗi trang mang theo commit đã build ra nó, và smoke test chờ tới khi site thật phục vụ đúng commit đó:

```html
<meta name="build-sha" content="<git commit SHA>" />
```

```bash
live=$(curl -s https://thaihuyhoang.me/ | grep -o 'name="build-sha" content="[^"]*"' | cut -d'"' -f4)
[ "$live" = "$GITHUB_SHA" ] || exit 1
```

## Nên giữ trong mọi pipeline

- Ghim action bên ngoài theo commit SHA, ghi phiên bản trong comment.
- Dừng sớm với thông báo rõ ràng khi thiếu secret.
- Smoke test URL thật sau khi deploy, và kiểm tra nó đang chạy đúng commit vừa build, không chỉ kiểm mã `200`.
- Dùng `concurrency` để hai lần push không deploy cùng lúc.
- Máy local và CI dùng chung một lệnh deploy (ở đây là `npm run deploy:upload`), để hai bên không lệch nhau.
