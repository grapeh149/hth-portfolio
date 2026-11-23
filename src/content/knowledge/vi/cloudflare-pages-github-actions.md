---
title: "Deploy lên Cloudflare Pages bằng GitHub Actions: pipeline, nhánh production và preview, và smoke test kiểm đúng commit"
summary: Toàn bộ pipeline của chính trang này, vì sao một lần deploy có thể "thành công" vào Preview trong khi site thật không đổi, quyền token mà việc deploy thật sự cần, smoke test chờ site thật chạy đúng commit vừa build, và bảng các lỗi pipeline này đã gặp.
---

Dành cho người deploy site tĩnh (Astro, Vite, Hugo…) lên Cloudflare Pages từ CI; cần biết workflow GitHub Actions và repository secret là gì. Workflow dưới đây là bản site này đang chạy (`.github/workflows/deploy.yml`, rút gọn), output lấy từ Wrangler 4.166 và các lần deploy thật của project ngày 2026-11-23. Các thực hành CI chung (runner, cache, OIDC) nằm ở [GitLab CI/CD và self-hosted runner](/vi/knowledge/gitlab-ci-runners/).

## Pipeline

Project Pages dùng **Direct Upload**: Cloudflare không build gì. GitHub Actions build site rồi tải `dist/` lên bằng Wrangler, CLI của Cloudflare.

```plaintext
 push lên main ──▶ job "deploy" của GitHub Actions
                   1. dừng ngay nếu thiếu secret
                   2. npm ci, npm run build
                      (SHA của commit → <meta name="build-sha">)
                   3. wrangler pages deploy dist --branch main
                          │
                          ▼
           ┌──────────────────────────────┐
           │ Project Pages hth-portfolio  │
           │ --branch main  → Production  │ ← thaihuyhoang.me
           │ nhánh khác     → Preview     │ ← <nhánh>.<project>
           └──────────────┬───────────────┘   .pages.dev
                          ▼
                   4. smoke test: build-sha của site thật =
                      commit này, rồi /, /vi/ và CV → 200

 pull request ──▶ job "check": chỉ npm ci, npm run build
```

```yaml
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
  schedule:
    - cron: "17 0 1 * *" # build lại hằng tháng: số "3 mos" trên CV được tính lúc build

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }} # không bao giờ huỷ deploy production giữa chừng

jobs:
  deploy:
    if: github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    env:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
    steps:
      - name: Check Cloudflare secrets
        run: |
          if [ -z "$CLOUDFLARE_API_TOKEN" ] || [ -z "$CLOUDFLARE_ACCOUNT_ID" ]; then
            echo "::error::Thiếu secret CLOUDFLARE_API_TOKEN hoặc CLOUDFLARE_ACCOUNT_ID"; exit 1
          fi
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npm run build
        env:
          PUBLIC_COMMIT_SHA: ${{ github.sha }} # ghi vào <meta name="build-sha">
      - run: npm run deploy:upload # = wrangler pages deploy dist --project-name hth-portfolio --branch main
```

- Action được **ghim theo SHA của commit**, kèm phiên bản trong comment: tag có thể bị dời sang code độc, SHA thì không. Nâng cấp là đổi cả hai.
- Lệnh deploy nằm trong `package.json` (`deploy:upload`), nên deploy từ laptop và từ CI chạy cùng một lệnh, không thể lệch nhau.

## Quyền token mà việc deploy cần

Lần deploy đầu thất bại với:

```text
A request to the Cloudflare API (/accounts/***/pages/projects/hth-portfolio/upload-token) failed.
Authentication error [code: 10000]
```

Token có **Cloudflare Pages: Read**, cộng hai quyền không liên quan (*Account Custom Pages* và *Access: Custom Pages*): gõ "Pages" vào ô chọn quyền thì cả ba cùng hiện ra, và dropdown cuối mặc định là `Read`. Deploy chỉ cần đúng một dòng: **Account → Cloudflare Pages → Edit**, giới hạn ở tài khoản sở hữu project.

- Wrangler in ra *Super Administrator - All Privileges*. Đó là vai trò của bạn trên tài khoản, không phải những gì token được phép làm.
- Cloudflare trả mã `10000` cho cả token sai lẫn token đúng nhưng thiếu quyền. Trang tóm tắt của token cho biết là trường hợp nào.

## Production hay Preview: nhánh quyết định

Mỗi project Pages có một **production branch**. Deploy với `--branch <production branch>` thì vào Production; tên nhánh nào khác cũng thành một bản Preview ở `<nhánh>.<project>.pages.dev`, và **site thật không đổi**. Không có `--branch` thì Wrangler lấy nhánh git hiện tại.

Chuyện đã xảy ra ở đây: project được tạo với production branch là `production`, theo gợi ý của Wrangler, trong khi repo ở `main`. Mọi lần deploy đều thành Preview ở `main.hth-portfolio.pages.dev` mà CI vẫn xanh. Sau đó, việc nối project với GitHub đổi production branch thành `main` và còn khiến Cloudflare tự build mỗi lần push; bản build đầu tiên của nó trả 404 cho mọi trang. Hai đường deploy cho một site là thừa một: build của Cloudflare đã bị ngắt, và lệnh deploy giờ truyền `--branch main` tường minh.

Kiểm bản deploy đã đi đâu:

```text
$ npx wrangler pages deployment list --project-name hth-portfolio
 Environment  Branch   Source    Status            (đã bỏ bớt cột)
 Production   main     996000a   5 minutes ago
 Preview      preview  5c731cd   7 minutes ago
 Production   main     5c731cd   1 hour ago
```

Preview cũng hữu ích khi dùng có chủ đích: `wrangler pages deploy dist --project-name hth-portfolio --branch preview` đăng một bản build lên `preview.hth-portfolio.pages.dev` để xem lại mà không đụng tới production.

## Smoke test kiểm commit, không chỉ kiểm status code

Smoke test đầu tiên chỉ kiểm site thật trả `200`. Khi bản deploy rơi vào Preview, site cũ vẫn trả `200`. Giờ trang nào cũng mang commit mà nó được build từ đó, và smoke test chờ tới khi site thật chạy đúng commit ấy:

```bash
for i in $(seq 1 12); do
  live=$(curl -sS --max-time 15 "https://thaihuyhoang.me/" \
    | grep -o 'name="build-sha" content="[^"]*"' | cut -d'"' -f4 || true)
  [ "$live" = "$GITHUB_SHA" ] && break
  echo "site đang chạy build ${live:-?}, chờ ${GITHUB_SHA}..."; sleep 5
done
[ "$live" = "$GITHUB_SHA" ] || { echo "::error::Site thật chưa lên commit $GITHUB_SHA"; exit 1; }
```

Vòng lặp cho bản deploy mới một phút để tới edge. Ngay sau khi đợt bài trước được push, site thật báo `content="996000a8ceff…"`, đúng commit trong danh sách deploy ở trên.

## Khi deploy hỏng

| Triệu chứng | Nguyên nhân | Cách xử lý |
|---|---|---|
| `Authentication error [code: 10000]` ở `upload-token` | Token sai hoặc thiếu quyền **Cloudflare Pages → Edit** | Xem trang tóm tắt của token; thêm quyền trên đúng tài khoản |
| Deploy thành công, site thật không đổi | `--branch` không phải production branch của project, nên rơi vào Preview | `wrangler pages deployment list`: cột Environment phải là `Production` |
| CI xanh, site cũ vẫn chạy | Smoke test chỉ kiểm `200` | So build SHA của site thật với `$GITHUB_SHA` |
| Mỗi lần push deploy hai lần, hoặc xuất hiện bản deploy hỏng mà CI không tạo | Git integration của chính Pages cũng đang build | Ngắt nó trong cài đặt project; giữ một đường deploy |
| Job deploy lỗi ở bước "Check Cloudflare secrets" | Chưa đặt secret cho repo hoặc environment này | Settings → Secrets and variables → Actions |
| Hai lần push sát nhau, bản cũ hơn lại lên production | Các lần deploy chạy song song | `concurrency` mỗi nhánh một group, và không huỷ deploy production |
| Một bản release lỗi đang chạy | Bất kỳ | Dashboard Pages → Deployments → rollback về bản production trước, rồi sửa tiếp |

## Đi xa hơn

- **Preview deployment cho từng pull request**, đăng URL thành comment, để người review thấy thay đổi đang chạy.
- **`_headers` và `_redirects`** trong thư mục output cho security header, cache và redirect (site này giữ HSTS và cache header ở đó); thử bằng `wrangler pages dev dist`, vì server xem trước tĩnh thông thường không áp dụng chúng.
- **Pages Functions** cho các phần nhỏ phía server (form, redirect có logic) mà không cần backend riêng.
- **Tính năng Cloudflare phía trước site** (cache, chế độ SSL, rule): [Cloudflare cho vận hành](/vi/knowledge/cloudflare-operations/); phần DNS khi gắn custom domain: [Debug DNS](/vi/knowledge/dns-debugging-cloudflare/).
