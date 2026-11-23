---
title: "Docker thực chiến: image, Compose và những chỗ hay hỏng trên production"
summary: Những gì cần nắm để chạy Docker tốt trong công việc. Image và container thực sự hoạt động thế nào, Dockerfile build nhanh và chạy an toàn, volume, mạng, Compose, log và mã thoát, cùng danh sách kiểm tra khi có sự cố. Cuối bài có phần nâng cao.
---

Dành cho lập trình viên và người vận hành dùng container trong công việc; bài giả định bạn biết Linux cơ bản ([Linux cho công việc vận hành](/vi/knowledge/linux-server-essentials/)). Các ví dụ đã được chạy trên Docker Engine 29.10 với Compose 5.8 trên Linux; gần như mọi thứ đều chạy giống vậy trên các bản cũ hơn.

## Cách Docker hoạt động, trong một phút

- **Image** là một chồng layer chỉ đọc cộng thêm metadata: lệnh mặc định, biến môi trường, user, cổng expose. Mỗi lệnh `RUN`, `COPY`, `ADD` trong Dockerfile tạo thêm một layer.
- **Container** là một tiến trình được chạy từ image, có thêm một layer ghi được mỏng ở trên cùng. Mọi thứ ghi vào layer này mất khi container bị xoá. Dữ liệu cần giữ lại phải nằm trong volume.
- Sự cô lập đến từ kernel Linux, không phải máy ảo. **Namespace** cho tiến trình một góc nhìn riêng về PID, mạng, mount và hostname, còn **cgroups** giới hạn CPU và bộ nhớ của nó. Chạy `ps aux` trên máy chủ sẽ thấy tiến trình của container như mọi tiến trình khác.
- Container sống chừng nào tiến trình chính (PID 1) còn chạy. Tiến trình đó thoát thì container dừng.

```plaintext
   container A          container B
┌──────────────────┐ ┌──────────────────┐
│ layer ghi được   │ │ layer ghi được   │  mất khi docker rm
└────────┬─────────┘ └─────────┬────────┘
┌────────┴─────────────────────┴────────┐
│ COPY dist/           (layer)          │  image myapp:1.4.2
│ COPY node_modules/   (layer)          │  chỉ đọc, dùng chung
│ node:24-slim         (các layer gốc)  │  cho mọi container
└───────────────────────────────────────┘
┌───────────────────────────────────────┐
│ volume pgdata, mount vào container    │  còn lại sau docker rm
└───────────────────────────────────────┘
```

## Lệnh dùng hằng ngày

```bash
docker ps -a                                  # mọi container, kể cả container đã dừng
docker logs -f --tail 100 app                 # theo dõi 100 dòng cuối
docker exec -it app sh                        # mở shell trong container đang chạy
docker inspect -f '{{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}' app
docker stats --no-stream                      # CPU, bộ nhớ, mạng của từng container
docker run --rm -it --entrypoint sh myapp:1.4.2   # xem bên trong image mà không chạy ứng dụng
docker cp app:/app/config.yml .               # chép file ra (hoặc vào)
docker image history myapp:1.4.2              # các layer và dung lượng từng layer
docker system df                              # dung lượng của image, container, volume, build cache
```

Dọn dung lượng ổ đĩa:

```bash
docker container prune      # container đã dừng
docker image prune -a       # image không container nào dùng
docker builder prune        # build cache, thường là thứ chiếm nhiều nhất
docker volume prune -a      # mọi volume không container nào tham chiếu, kể cả volume có tên
```

Lệnh cuối cùng xoá dữ liệu. Một volume bị coi là không dùng ngay khi không còn container nào tham chiếu tới nó, và đó chính là tình trạng ngay sau `docker compose down` hay `docker rm`. Trên server giữ database trong volume, hãy chạy `docker volume ls` và đọc kỹ trước.

## Dockerfile build nhanh và chạy an toàn

Lấy ứng dụng Node làm ví dụ; Python, Go hay Java dùng cùng cấu trúc này.

```dockerfile
# syntax=docker/dockerfile:1

# 1. Dependency: layer này chỉ build lại khi package*.json thay đổi
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# 2. Build, sau đó bỏ dev dependency
FROM deps AS build
COPY . .
RUN npm run build && npm prune --omit=dev

# 3. Runtime: chỉ những gì ứng dụng cần để chạy
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
```

```text
# .dockerignore
.git
node_modules
dist
.env
*.log
```

Vì sao viết như vậy:

- **Thứ tự để tận dụng cache.** Docker dùng lại một layer cho tới khi lệnh hoặc các file nó chép vào thay đổi, và build lại mọi layer phía sau thay đổi đầu tiên. Chỉ chép `package.json` và lockfile trước `npm ci` nghĩa là dependency chỉ cài lại khi chúng thay đổi, không phải mỗi lần sửa code. Cách này dùng được với `requirements.txt`, `go.mod` hay `pom.xml`.
- **Multi-stage build.** Trình biên dịch, dev dependency và mã nguồn nằm lại ở các stage trước. Image cuối chỉ chứa những gì cần để chạy, nên nhỏ hơn và ít gói phải vá hơn.
- **`.dockerignore`.** Thiếu file này, `COPY . .` sẽ đưa `.git`, `node_modules` trên máy và `.env` vào build. Build chậm hơn, và secret có thể nằm luôn trong image.
- **Ghim phiên bản base image.** Dùng `node:24-slim`, không dùng `latest`. Muốn build lặp lại được hoàn toàn thì ghim cả digest (`node:24-slim@sha256:…`) và để Renovate hoặc Dependabot đề xuất cập nhật.
- **User không phải root.** Image Node chính thức có sẵn user `node` (UID 1000). Nếu ứng dụng bị chiếm quyền, kẻ tấn công chỉ là một user thường trong container chứ không phải root.
- **Dạng exec cho `CMD`.** `CMD ["node", "dist/server.js"]` chạy node trực tiếp làm PID 1. Dạng shell, `CMD node dist/server.js`, chạy nó bên dưới `/bin/sh -c`, và không phải shell nào cũng chuyển tiếp tín hiệu. Nếu cần một entrypoint script, kết thúc nó bằng `exec "$@"` để ứng dụng thay chỗ shell.
- **Một lệnh `RUN` cho việc cài gói.** `RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*`. Nếu `apt-get update` nằm ở layer riêng, layer đó bị cache lại và những lần cài sau dùng danh sách gói đã cũ.

Phần còn lại có trong [build best practices](https://docs.docker.com/build/building/best-practices/) của Docker.

### Không để secret nằm trong image

Giá trị đặt bằng `ENV` hay `ARG`, và mọi file `COPY` vào, đều nằm lại trong image. Ai pull được image là đọc được, kể cả khi một layer sau đã xoá file. Khi chính bước build cần token (ví dụ để cài từ npm registry riêng), hãy dùng build secret. Secret chỉ được mount trong lúc lệnh `RUN` đó chạy:

```dockerfile
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci
```

```bash
docker build --secret id=npmrc,src=$HOME/.npmrc -t myapp:1.4.2 .
```

Secret lúc chạy, như mật khẩu database, được truyền vào khi container khởi động (biến môi trường, env file, file mount vào) và không bao giờ build vào image. Xem thêm [build secrets](https://docs.docker.com/build/building/secrets/).

### PID 1 và tắt ứng dụng cho êm

`docker stop` gửi stop signal của image (SIGTERM, trừ khi Dockerfile đặt `STOPSIGNAL` khác), chờ 10 giây, rồi gửi SIGKILL. Có hai chỗ hay hỏng:

1. **Tín hiệu không tới được ứng dụng.** Do dùng `CMD` dạng shell, hoặc entrypoint script thiếu `exec`.
2. **Ứng dụng nhận được nhưng phớt lờ.** Kernel không áp hành vi mặc định của tín hiệu cho PID 1, nên tiến trình không tự cài handler cho SIGTERM sẽ cứ thế chạy tiếp. Node là ví dụ kinh điển.

Sửa trong ứng dụng bằng cách xử lý SIGTERM (ngừng nhận request, làm nốt các request đang dở, rồi thoát), hoặc chạy container với `--init` (`init: true` trong Compose). Cờ này đặt một tiến trình init rất nhỏ làm PID 1; nó chuyển tiếp tín hiệu và dọn tiến trình zombie.

Triệu chứng rất dễ nhận ra: `docker stop` lần nào cũng mất 10 giây và mã thoát là 137. Đo thật với tiến trình chính là `sleep 300`, vốn không cài bộ xử lý tín hiệu nào:

| Container | `docker stop` mất | Mã thoát |
|---|---|---|
| `docker run -d nginx:1.30 sleep 300` | 10,3 giây | 137: SIGKILL sau khi hết thời gian chờ |
| như trên, thêm `--init` | 0,3 giây | 131: stop signal của image nginx là SIGQUIT (128 + 3) |
| thêm `--init --stop-signal SIGTERM` | 0,2 giây | 143: SIGTERM (128 + 15) |

## Volume và bind mount

| Loại | Ví dụ | Dùng cho |
|---|---|---|
| Named volume | `-v pgdata:/var/lib/postgresql` | Database và dữ liệu khác để Docker quản lý |
| Bind mount | `-v "$PWD/nginx.conf:/etc/nginx/nginx.conf:ro"` | File cấu hình, mã nguồn khi phát triển |
| tmpfs | `--tmpfs /tmp` | Vùng tạm trong RAM, mất khi container dừng |

- Mount vào đường dẫn nào thì che mất những gì image có sẵn ở đường dẫn đó.
- **"Permission denied" trên bind mount** thường do lệch UID. Tiến trình bên trong chạy với một UID (1000, 999...), còn thư mục trên máy chủ thuộc về UID khác. Chỉ con số mới quan trọng, tên không quan trọng. `chown` thư mục trên máy chủ về UID của container, hoặc chạy container với `--user "$(id -u):$(id -g)"`.
- **Trên máy có SELinux** (Fedora, RHEL), thêm `:Z` (riêng cho container này) hoặc `:z` (dùng chung) để Docker gán lại nhãn cho thư mục: `-v "$PWD/data:/data:Z"`. Tuyệt đối không dùng với thư mục hệ thống như `/home` hay `/etc`.
- **Kiểm xem image cần dữ liệu ở đâu.** Image Postgres 18 đã chuyển thư mục dữ liệu sang `/var/lib/postgresql/18/docker` và cần volume mount ở `/var/lib/postgresql`. Mount vào đường dẫn cũ, `/var/lib/postgresql/data`, thì container thoát với lỗi dẫn tới [thay đổi này](https://github.com/docker-library/postgres/pull/1259).
- **Backup database bằng công cụ của chính nó**, đừng chép file trong volume khi database đang chạy: `docker exec db pg_dump -U app app > app.sql` (chi tiết ở [backup PostgreSQL](/vi/knowledge/postgresql-operations/#backup-restore-được)). Với các volume khác:

```bash
docker run --rm -v appdata:/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/appdata.tgz -C /data .
```

## Mạng

- **`-p 8080:80` publish trên mọi card mạng của máy chủ**, và Docker tự thêm rule firewall cho nó, nên rule ufw hay firewalld trên máy không chặn được lưu lượng này. Với dịch vụ đứng sau reverse proxy trên cùng máy, hãy bind vào localhost: `-p 127.0.0.1:8080:80`. Chi tiết trong [packet filtering and firewalls](https://docs.docker.com/engine/network/packet-filtering-firewalls/).
- **Bên trong container, ứng dụng phải lắng nghe trên `0.0.0.0`.** Ứng dụng bind vào `127.0.0.1` vẫn trả lời `docker exec app curl localhost:3000`, nhưng không nhận được request đi qua cổng đã publish.
- **Container tìm nhau bằng tên** trên user-defined network, nhờ DNS có sẵn của Docker: `postgres://db:5432`. Network `bridge` mặc định không làm được việc này. Compose tạo một network riêng cho mỗi project, nên dùng tên service là chạy ngay.
- **Giữa các container, dùng cổng của container**, không dùng cổng đã publish: `db:5432`, kể cả khi máy chủ map nó ra `15432`.
- **Muốn gọi dịch vụ trên máy chủ** từ container trên Linux, thêm `--add-host=host.docker.internal:host-gateway` (`extra_hosts` trong Compose) rồi kết nối tới `host.docker.internal`. Dịch vụ trên máy chủ phải lắng nghe ở địa chỉ mà container tới được, không chỉ `127.0.0.1`.

Để nhìn mạng đúng như container nhìn, mà không phải cài thêm công cụ vào image ([netshoot](https://github.com/nicolaka/netshoot) có sẵn curl, dig, ss, tcpdump và nhiều thứ khác):

```bash
docker run --rm -it --network container:app nicolaka/netshoot   # dùng chung network namespace với app
docker network ls
docker network inspect myproject_default      # container nào đang gắn vào, kèm IP
```

## Compose cho dịch vụ thật

```yaml
# compose.yaml
services:
  app:
    image: registry.example.com/myapp:1.4.2
    environment:
      DATABASE_URL: postgres://app:${DB_PASSWORD}@db:5432/app
    ports:
      - "127.0.0.1:3000:3000"
    depends_on:
      db:
        condition: service_healthy
    restart: unless-stopped
    init: true
    deploy:
      resources:
        limits:
          memory: 512M
          cpus: "1.0"

  db:
    image: postgres:18
    environment:
      POSTGRES_USER: app
      POSTGRES_DB: app
      POSTGRES_PASSWORD: ${DB_PASSWORD}
    volumes:
      - pgdata:/var/lib/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d app"]
      interval: 5s
      timeout: 3s
      retries: 10
    restart: unless-stopped

volumes:
  pgdata:
```

`${DB_PASSWORD}` được đọc từ file `.env` nằm cạnh `compose.yaml`. Đừng đưa file đó lên git.

```bash
docker compose up -d                          # tạo hoặc cập nhật những gì đã thay đổi
docker compose up -d --wait                   # trong CI: chỉ trả về khi các service đã healthy
docker compose ps
docker compose logs -f app
docker compose config                         # cấu hình cuối cùng, đã thay giá trị biến
docker compose pull && docker compose up -d   # deploy tag image mới
docker compose exec db sh
docker compose down                           # xoá container và network, giữ volume
docker compose down -v                        # xoá luôn volume, database đi theo
```

- `depends_on` một mình chỉ chờ container database khởi động, không chờ database sẵn sàng nhận kết nối. `condition: service_healthy` mới chờ healthcheck. Ứng dụng vẫn nên tự thử kết nối lại, vì database có thể restart vào lúc khác.
- Khi một giá trị không như mong đợi, chạy `docker compose config` trước tiên.
- Deploy bằng tag cố định (số phiên bản hoặc SHA của commit), không dùng `latest`. Biết chính xác cái gì đang chạy, và rollback chỉ là sửa một dòng.
- `restart: unless-stopped` đưa container chạy lại sau khi crash hoặc reboot, miễn là Docker tự khởi động cùng máy (`systemctl enable docker`).
- Khoá `version:` ở đầu file đã lỗi thời. Compose hiện tại bỏ qua nó và in cảnh báo.

## Log, giới hạn tài nguyên và mã thoát

Log driver mặc định `json-file` không rotate gì cả, nên trên server bận rộn log container sẽ dần lấp đầy `/var/lib/docker`. Bật rotate một lần trong `/etc/docker/daemon.json`:

```json
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
```

Sau đó chạy `sudo systemctl restart docker`. Hai điểm cần nhớ: cấu hình chỉ áp cho container tạo sau khi đổi (tạo lại bằng `docker compose up -d --force-recreate`), và restart daemon sẽ restart luôn các container đang chạy, trừ khi đặt `"live-restore": true`. Xem [configure logging drivers](https://docs.docker.com/engine/logging/configure/).

Nên đặt cả giới hạn bộ nhớ: `--memory 512m`, hoặc `deploy.resources.limits` trong Compose. Không có giới hạn, một container rò rỉ bộ nhớ có thể đẩy cả máy vào OOM killer, và kernel tự chọn tiến trình phải chết. Chưa chắc đó đã là tiến trình đang rò rỉ.

Mã thoát (`docker inspect -f '{{.State.ExitCode}}' app`):

| Mã | Thường có nghĩa là |
|---|---|
| 0 | Tiến trình chính kết thúc bình thường. Với dịch vụ lẽ ra phải chạy liên tục, có thể nó đã chạy ngầm ra background hoặc không có việc gì làm |
| 1 | Lỗi của ứng dụng. Đọc `docker logs` |
| 125 | Bản thân `docker run` lỗi (cờ không tồn tại, tuỳ chọn sai) |
| 126 | Lệnh có tồn tại nhưng không chạy được (thiếu quyền, không phải file thực thi) |
| 127 | Không có lệnh đó trong image |
| 137 | Bị SIGKILL (128 + 9): OOM killer (`OOMKilled=true`) hoặc `docker stop` hết thời gian chờ |
| 143 | Kết thúc bởi SIGTERM (128 + 15), kết quả bình thường của `docker stop`. Image đặt `STOPSIGNAL` khác cho ra 128 + số của tín hiệu đó (nginx: 131) |

## Khi có sự cố

- **Container thoát ngay sau khi chạy.** Xem `docker logs app` và mã thoát trước. Sau đó chạy image với shell để xem bên trong: `docker run --rm -it --entrypoint sh myapp:1.4.2`. Nguyên nhân hay gặp: thiếu biến môi trường, sai đường dẫn, hoặc tiến trình tự fork ra background nên PID 1 thoát.
- **`exec format error`.** Image được build cho kiến trúc CPU khác (laptop arm64, server amd64), hoặc entrypoint script thiếu dòng `#!/bin/sh`. Kiểm bằng `docker image inspect -f '{{.Architecture}}' myapp:1.4.2`, và build cho server bằng `docker buildx build --platform linux/amd64`.
- **Không truy cập được cổng.** Ứng dụng bên trong có lắng nghe trên `0.0.0.0` không (`ss -tlnp` trong netshoot)? Cổng đã được publish chưa (`docker port app`)? Sau đó mới tới firewall trên máy và security group trên cloud.
- **"Permission denied" trên volume.** Lệch UID hoặc nhãn SELinux, xem phần trên.
- **Container này không phân giải được tên container kia.** Cả hai có nằm chung một user-defined network không? `docker network inspect` sẽ cho biết.
- **Ổ đĩa đầy.** `docker system df`, rồi dọn build cache và image cũ. File log của mỗi container nằm trong `/var/lib/docker/containers/`; `docker inspect -f '{{.LogPath}}' app` cho đường dẫn chính xác.
- **Chạy được trên máy mình mà không chạy trên server.** So digest của image (`docker image inspect -f '{{index .RepoDigests 0}}' myapp:1.4.2`), cấu hình cuối cùng (`docker compose config`) và kiến trúc CPU.
- **`permission denied while trying to connect to the Docker daemon socket`.** User chưa thuộc nhóm `docker`, hoặc chưa đăng nhập lại từ lúc được thêm vào.

## Bảo mật cơ bản

- **Nhóm `docker` tương đương root trên máy chủ.** Ai nói chuyện được với Docker socket đều có thể chạy một container mount cả `/` của máy chủ. Chỉ thêm những user và CI runner vốn đã có quyền root. Mount `/var/run/docker.sock` vào container, một lối tắt hay gặp ở CI job và dashboard, cũng vậy.
- **Chạy với ít quyền hơn** bất cứ khi nào ứng dụng cho phép:

```bash
docker run -d --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges \
  --user 1000:1000 myapp:1.4.2
```

- **Giữ image nhỏ và mới.** Dùng base image chính thức hoặc đã được xác minh, bản `-slim` hoặc distroless, build lại định kỳ để nhận bản vá bảo mật, và quét image trong CI (Trivy, Grype hoặc Docker Scout).
- **Không publish cổng database** ra internet. Chỉ để ứng dụng gọi tới database qua network của Docker.

[Security overview](https://docs.docker.com/engine/security/) của Docker đi sâu hơn.

## Đi xa hơn

- **Bên dưới lớp vỏ.** `docker inspect -f '{{.State.Pid}}' app` cho PID của container trên máy chủ, và `sudo nsenter -t <pid> -n ss -tlnp` chạy `ss` của máy chủ bên trong network namespace của container. Từ đó tìm hiểu tiếp: overlay filesystem, cgroups v2 (xem [Linux cho công việc vận hành](/vi/knowledge/linux-server-essentials/)), và chuỗi Docker → containerd → runc chạy container theo chuẩn OCI.
- **BuildKit trong CI.** Image nhiều kiến trúc (`docker buildx build --platform linux/amd64,linux/arm64`) và build cache chia sẻ qua registry (`--cache-to`/`--cache-from` với `type=registry`) thường rút ngắn thời gian build nhiều nhất. BuildKit rootless và Buildah build được image mà không cần runner privileged hay Docker socket của máy chủ.
- **Podman và rootless Docker.** Podman không cần daemon, mặc định chạy rootless và CLI gần như giống Docker (mặc định trên Fedora và RHEL); rootless Docker và `userns-remap` ánh xạ root trong container thành một user không có đặc quyền trên máy chủ.
- **Chuỗi cung ứng phần mềm.** SBOM và provenance attestation sinh ra lúc build, ký image bằng cosign, ghim image theo digest.
- **Kubernetes.** Healthcheck thành probe, giới hạn thành `resources`, volume thành PersistentVolume, và một service trong Compose thành một Deployment cộng một Service: bắt đầu từ [Kubernetes cơ bản](/vi/knowledge/kubernetes-basics/).
