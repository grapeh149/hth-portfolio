---
title: "GitLab CI/CD và self-hosted runner: pipeline nhanh, an toàn, dễ debug"
summary: GitLab chạy một job như thế nào, một pipeline đủ các phần thiết yếu (rules, needs, cache, artifacts, environment), biến và OIDC thay cho key cloud lưu sẵn, build image trong CI, tự vận hành runner, và danh sách kiểm tra khi pipeline trục trặc.
---

Dành cho người viết file `.gitlab-ci.yml` hoặc vận hành GitLab runner; bài giả định bạn biết Git và Docker cơ bản ([Docker thực chiến](/vi/knowledge/docker-essentials/)). YAML trong bài đã được kiểm với schema CI chính thức của GitLab, các dữ kiện được đối chiếu với tài liệu GitLab (GitLab 18/19, GitLab Runner 19). Những từ khoá mới có thể chưa có trên các bản self-managed cũ.

## GitLab chạy một job như thế nào

```plaintext
                HTTPS, luôn do runner mở
┌────────────┐                          ┌──────────────────┐
│ GitLab     │◄── 1. có job nào? ───────│ gitlab-runner    │
│ pipeline,  │── 2. job, biến ─────────►│ (subnet private) │
│ biến,      │                          │                  │
│ artifact,  │◄── 4. log, artifact ─────│  ┌────────────┐  │
│ log job    │                          │  │3. container│  │
└────────────┘                          │  │   của job  │  │
                                        │  └────────────┘  │
                                        └──────────────────┘
```

- **GitLab** lưu pipeline: có những job nào, chạy theo thứ tự nào, với biến gì. GitLab không bao giờ chủ động kết nối tới runner.
- **Runner** hỏi GitLab qua HTTPS để nhận job, chạy nó, và gửi log về. Vì runner là bên mở kết nối, nó chỉ cần HTTPS chiều ra tới GitLab và không cần mở cổng chiều vào nào, nên runner đặt trong private subnet vẫn chạy được.
- **Executor** quyết định job chạy ở đâu. Với executor `docker`, mỗi job có một container mới từ `image:` của job, repo được clone vào `$CI_PROJECT_DIR`, và không có gì còn lại sau job trừ khi lưu thành cache hoặc artifacts.
- **Các stage** chạy lần lượt; các job cùng stage chạy song song. `needs:` thay đổi điều đó: job bắt đầu ngay khi các job nó cần đã xong, bất kể ở stage nào.

Phần lớn lỗi "máy tôi chạy được mà CI thì không" đến từ môi trường mới tinh đó: image khác, không có file từ các job trước, không có terminal tương tác, và chỉ có những biến GitLab truyền vào.

## Một pipeline đủ phần cơ bản

```yaml
stages: [test, build, deploy]

# MR thì chạy merge request pipeline, còn lại chạy branch pipeline, không bao giờ cả hai cho cùng một lần push
workflow:
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS
      when: never
    - if: $CI_COMMIT_BRANCH
    - if: $CI_COMMIT_TAG

default:
  image: node:24-slim
  interruptible: true # pipeline mới hơn trên cùng branch sẽ huỷ pipeline này

test:
  stage: test
  cache:
    key:
      files: [package-lock.json] # chỉ tạo cache mới khi dependency thay đổi
    paths: [.npm/]
  script:
    - npm ci --cache .npm --prefer-offline
    - npm test
  artifacts:
    when: always
    reports:
      junit: junit.xml # kết quả test hiện ngay trong merge request
    expire_in: 1 week

build-image:
  stage: build
  image: docker:29-cli
  services:
    - docker:29-dind
  variables:
    DOCKER_TLS_CERTDIR: "/certs"
  before_script:
    - echo "$CI_REGISTRY_PASSWORD" | docker login -u "$CI_REGISTRY_USER" --password-stdin "$CI_REGISTRY"
  script:
    - docker build -t "$CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA" .
    - docker push "$CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA"
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH

deploy-production:
  stage: deploy
  image: alpine:3
  needs: [build-image]
  environment:
    name: production
    url: https://app.example.com
  resource_group: production # mỗi lúc chỉ một lần deploy
  interruptible: false # không bao giờ huỷ deploy giữa chừng
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
      when: manual
  script:
    - ./deploy.sh "$CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA"
```

### workflow: pipeline nào được chạy

Không có `workflow:rules`, một lần push lên branch đang có merge request mở có thể sinh hai pipeline: branch pipeline và merge request pipeline. Bốn rule ở trên là mẫu được GitLab ghi trong tài liệu: có MR thì chạy merge request pipeline, bỏ branch pipeline trong trường hợp đó, còn lại chạy branch pipeline và tag pipeline.

### rules: job có được thêm vào không, và thêm thế nào

- Rule được xét từ trên xuống, và **rule đầu tiên khớp sẽ quyết định**. Không rule nào khớp thì job không được thêm vào pipeline.
- `when: never` loại job; `when: manual` thêm job dưới dạng nút bấm; `when: on_success` là mặc định.
- Job manual khai báo trong `rules` khiến pipeline không kết thúc cho tới khi có người chạy nó; pipeline hiện trạng thái **blocked**. Đó chính là điều mong muốn trước khi deploy production. Thêm `allow_failure: true` nếu job manual đó là tuỳ chọn.
- `rules: changes` so các file thay đổi trong lần push. Với **branch mới**, và với pipeline không có push (tag, lịch chạy, chạy tay), điều kiện này luôn đúng nên job vẫn chạy. `changes: compare_to: refs/heads/main` giúp so sánh rõ ràng.
- `only:` và `except:` là cú pháp cũ. Đừng trộn chúng với `rules:` trong cùng một job.

### needs: chạy sớm nhất có thể

`needs: [build-image]` cho job deploy chạy ngay sau job đó thay vì chờ cả stage `build`. `needs: []` cho job chạy ngay khi pipeline được tạo, tiện cho các job lint. Hai điểm cần nhớ: job có `needs` chỉ tải artifacts từ các job nó liệt kê, và nếu `rules` loại job được cần ra khỏi pipeline thì pipeline sẽ không tạo được. Dùng `needs: [{ job: build-image, optional: true }]` khi job được cần lúc có lúc không.

### Cache hay artifacts?

| | Cache | Artifacts |
|---|---|---|
| Mục đích | Tốc độ: dependency tải từ internet | Kết quả: output build, report, file mà job sau cần |
| Lưu ở | Trên máy chạy runner, hoặc S3/GCS khi có distributed cache | Trong GitLab |
| Chắc chắn có? | Không. Runner khác, ổ đĩa bị dọn hay key mới đều làm cache trượt | Có, cho tới `expire_in` |
| Job sau dùng được | Job nào có cùng key, nếu chạy trên runner đang giữ cache đó | Job ở stage sau, hoặc job `needs` tới nó |

Đừng bao giờ dựa vào cache để chạy đúng. Nếu job sau bắt buộc phải có một file, truyền nó bằng artifacts. Và khi có nhiều runner, hãy cấu hình distributed cache (phần dưới), không thì mỗi runner giữ cache riêng và cache trượt trông như ngẫu nhiên.

## Biến và secret

Các biến có sẵn hay dùng: `CI_COMMIT_SHA` và `CI_COMMIT_SHORT_SHA`, `CI_COMMIT_REF_SLUG` (tên branch đã chuẩn hoá để dùng trong URL và tag), `CI_DEFAULT_BRANCH`, `CI_PIPELINE_SOURCE`, `CI_REGISTRY_IMAGE`, `CI_PROJECT_DIR`, `CI_ENVIRONMENT_NAME`, `CI_JOB_TOKEN`.

Biến tự khai báo ở **Settings → CI/CD → Variables** có các tuỳ chọn quan trọng:

- **Protected**: biến chỉ có trong pipeline của protected branch và protected tag. Bất ngờ kinh điển: credential production được đặt protected, nên cùng job đó chạy trên feature branch sẽ thấy giá trị rỗng. Đó là chủ ý; đừng "sửa" bằng cách bỏ protected.
- **Masked** (mặc định cho biến mới) ẩn giá trị trong log của job. Giá trị phải nằm trên một dòng, không có dấu cách, và dài ít nhất 8 ký tự. Masking chỉ áp cho log: script vẫn gửi giá trị đi đâu cũng được, và giá trị bị biến đổi (base64, escape) thì không được che. **Masked and hidden** còn chặn việc xem lại giá trị trên giao diện sau khi lưu.
- Loại **File** ghi giá trị ra một file tạm và đặt đường dẫn file vào biến. Dùng cho kubeconfig, chứng chỉ, file JSON của service account, vì công cụ thường cần đường dẫn.
- **Environment scope** giới hạn biến cho `production`, `staging/*`..., so với `environment:` của job.

`CI_DEBUG_TRACE: "true"` in ra mọi lệnh và mọi biến, kể cả secret. Chỉ dùng trên branch mình kiểm soát và xoá log job sau đó.

### OIDC thay cho key cloud lưu sẵn

Thay vì lưu access key AWS trong biến CI, hãy để job chứng minh danh tính bằng một token ngắn hạn do GitLab ký, và để AWS đổi nó lấy credential tạm thời:

```yaml
deploy-static:
  stage: deploy
  image:
    name: amazon/aws-cli:2.42.1
    entrypoint: [""]
  id_tokens:
    AWS_ID_TOKEN:
      aud: https://gitlab.example.com
  variables:
    AWS_ROLE_ARN: arn:aws:iam::123456789012:role/gitlab-deploy
    AWS_WEB_IDENTITY_TOKEN_FILE: /tmp/web-identity-token
  script:
    - echo "$AWS_ID_TOKEN" > "$AWS_WEB_IDENTITY_TOKEN_FILE"
    - aws sts get-caller-identity # xác nhận job đang dùng role nào
    - aws s3 sync dist/ s3://my-site-bucket/ --delete
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

AWS CLI và SDK tự đọc `AWS_ROLE_ARN` và `AWS_WEB_IDENTITY_TOKEN_FILE` rồi assume role. Phía AWS, đăng ký GitLab làm IAM OIDC identity provider (URL provider là URL GitLab của bạn, audience là `aud` ở trên) và cho role một trust policy chỉ nhận token từ đúng project và branch:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Federated": "arn:aws:iam::123456789012:oidc-provider/gitlab.example.com" },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "gitlab.example.com:aud": "https://gitlab.example.com",
          "gitlab.example.com:sub": "project_path:mygroup/myapp:ref_type:branch:ref:main"
        }
      }
    }
  ]
}
```

- Claim `sub` có dạng `project_path:{group}/{project}:ref_type:{branch|tag}:ref:{tên}`. Thiếu điều kiện `sub`, project nào trên GitLab đó cũng assume được role.
- AWS tải key ký của GitLab từ URL của provider, nên **GitLab phải truy cập được từ internet**. GitLab chỉ nằm sau VPN thì cần công khai các tài liệu OIDC discovery ở đâu đó trước (tài liệu GitLab có hướng dẫn).
- Trên GitLab Self-Managed và Dedicated, chỉ dùng được `sub` và `aud` làm condition key. Trên GitLab.com, AWS còn nhận `project_id` và `namespace_id`; nên ưu tiên chúng vì, khác với `project_path`, chúng không đổi khi group hay project bị đổi tên.

## Build image trong CI

| Cách | Làm thế nào | Cần để ý |
|---|---|---|
| Docker-in-Docker | Service `docker:dind` chạy một daemon riêng cho mỗi job | Runner phải `privileged`. Mỗi job bắt đầu với layer cache trống |
| Socket của máy chủ | Mount `/var/run/docker.sock` vào job | Mọi job điều khiển Docker daemon của máy chủ, tức là root trên máy chạy runner. Các job thấy và có thể phá container của nhau |
| Builder rootless | BuildKit rootless hoặc Buildah | Không cần privileged, không cần daemon. Cài đặt nhiều hơn một chút |

Với Docker-in-Docker dùng TLS (như pipeline ở trên), runner cần `privileged = true` và một volume `/certs/client` dùng chung (xem cấu hình bên dưới). Thiếu chúng sẽ gặp `Cannot connect to the Docker daemon at tcp://docker:2375`: từ Docker 19.03, service dind khởi động với TLS (cổng 2376), và client không tìm thấy chứng chỉ.

Vì mỗi job dind bắt đầu với cache trống, layer nào cũng bị build lại. Hãy giữ build cache trong registry:

```bash
docker buildx create --use --driver docker-container
docker buildx build \
  --cache-from type=registry,ref=$CI_REGISTRY_IMAGE:buildcache \
  --cache-to type=registry,ref=$CI_REGISTRY_IMAGE:buildcache,mode=max \
  -t "$CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA" --push .
```

Dòng tạo builder `docker-container` cần có vì driver `docker` mặc định chỉ xuất cache ra registry khi bật containerd image store.

Docker Hub giới hạn số lần pull ẩn danh, và runner bận rộn sẽ chạm giới hạn đó. Hãy pull base image qua Dependency Proxy của GitLab, `image: ${CI_DEPENDENCY_PROXY_GROUP_IMAGE_PREFIX}/node:24-slim`, hoặc qua một registry mirror.

## Tự vận hành runner

Tạo runner trên giao diện (ở project, group hoặc admin area: **CI/CD → Runners → New runner**). Tag, mô tả và tuỳ chọn "run untagged jobs" được đặt ở đó. GitLab trả về một runner authentication token bắt đầu bằng `glrt-`; đăng ký máy với token đó:

```bash
sudo gitlab-runner register --non-interactive \
  --url https://gitlab.example.com \
  --token "$RUNNER_TOKEN" \
  --executor docker \
  --docker-image alpine:3
```

Registration token kiểu cũ (`--registration-token`) đã bị deprecated; hãy dùng cách tạo runner như trên. Lệnh đăng ký ghi ra `/etc/gitlab-runner/config.toml`, sau đó tinh chỉnh tiếp:

```toml
concurrent = 8 # tổng số job chạy cùng lúc, tính chung mọi [[runners]] bên dưới

[[runners]]
  name = "docker-1"
  url = "https://gitlab.example.com"
  token = "glrt-..." # do gitlab-runner register ghi vào
  executor = "docker"
  limit = 8
  [runners.docker]
    image = "alpine:3"
    privileged = true # chỉ bật cho runner bắt buộc phải chạy Docker-in-Docker
    volumes = ["/certs/client", "/cache"]
    pull_policy = ["if-not-present"]
    memory = "4g"
  [runners.cache]
    Type = "s3"
    Shared = true
    [runners.cache.s3]
      ServerAddress = "s3.amazonaws.com"
      BucketName = "my-runner-cache"
      BucketLocation = "ap-southeast-1"
      AuthenticationType = "iam" # dùng instance profile, không để key trong file
```

- `concurrent` giới hạn số job của cả tiến trình; `limit` giới hạn cho một mục `[[runners]]`. Nếu `concurrent` vẫn là 1, job sẽ xếp hàng dù đăng ký bao nhiêu runner.
- `memory` giới hạn bộ nhớ cho mỗi container job. Không có nó, một job có thể đẩy cả máy vào OOM killer.
- `pull_policy = if-not-present` đỡ phải pull, nhưng image private đã cache có thể bị project khác trên cùng runner dùng mà không cần credential. Chỉ dùng trên runner dành riêng cho project của mình.
- `[runners.cache]` với S3 cho mọi runner dùng chung một cache. `AuthenticationType = "iam"` dùng instance profile của EC2 thay vì để key trong file.
- **Executor**: `shell` chạy job thẳng trên máy chủ với user `gitlab-runner`, nên các job dùng chung trạng thái và công cụ; `docker` cô lập mỗi job trong một container (lựa chọn thông dụng); `kubernetes` chạy mỗi job thành một pod; `docker-autoscaler` thêm bớt VM trên cloud khi có nhiều job.
- **Bảo vệ runner dùng để deploy.** Runner nắm quyền vào production chỉ nên chạy job từ protected branch và protected tag (một tuỳ chọn trên runner), và job tới được nó qua một tag riêng.

## Khi pipeline trục trặc

- **Job không xuất hiện.** `rules` của nó không khớp, hoặc `workflow:rules` đã bỏ cả pipeline. Mở **Build → Pipeline editor**: tab **Validate** mô phỏng việc tạo pipeline cho một branch, và **Full configuration** hiện YAML sau khi đã gộp mọi `include` và `extends`.
- **"This job is stuck because…" hoặc pending mãi.** Không có runner online nào có đủ các tag của job; runner là protected còn branch thì không; runner đang bị pause; hoặc `concurrent`/`limit` đã đầy. Trên máy chạy runner: `sudo gitlab-runner status`, `sudo gitlab-runner list`, `sudo gitlab-runner verify`, và `sudo journalctl -u gitlab-runner -f`.
- **Biến bị rỗng.** Biến là protected còn branch thì không, environment scope không khớp `environment:` của job, hoặc biến được khai báo ở project hay group khác.
- **Cache không bao giờ trúng.** Key đổi sau mỗi lần chạy, path nằm ngoài thư mục project (chỉ cache được path bên trong `$CI_PROJECT_DIR`), hoặc job rơi vào các runner khác nhau mà không có distributed cache.
- **`Cannot connect to the Docker daemon at tcp://docker:2375`.** Docker-in-Docker mà cấu hình TLS không khớp. Xem phần "Build image trong CI".
- **`exit code 137`.** Container của job bị SIGKILL, gần như luôn do OOM killer. Tăng `memory` cho runner, hoặc giảm lượng dữ liệu job nạp vào bộ nhớ (số tiến trình test chạy song song, số worker khi bundle).
- **Máy chạy runner hết ổ đĩa.** Image, container đã dừng và volume cache dồn lại. GitLab có sẵn script `clear-docker-cache` cho việc này; chạy nó bằng cron, hoặc `docker system prune` khi không có job nào đang chạy.
- **Chạy được ở máy mình mà không chạy trong CI.** Chạy image của job trên máy mình với code được mount vào, `docker run --rm -it -v "$PWD":/app -w /app node:24-slim bash`, rồi chạy từng dòng script. Khác biệt hay gặp: image thiếu công cụ, file chỉ có trên laptop (thường bị gitignore), không có TTY, và biến môi trường khác.
- **Mỗi lần push ra hai pipeline.** Branch pipeline và merge request pipeline cùng chạy. Dùng `workflow:rules` ở trên.

## Deploy và rollback

- Đặt `environment:` cho job deploy. GitLab sẽ ghi lại cái gì đã được deploy ở đâu, hiển thị trong **Operate → Environments**, và gắn link URL.
- `resource_group` buộc các lần deploy tới cùng một đích chạy lần lượt, kể cả giữa các pipeline khác nhau.
- **Protected environment** giới hạn người được chạy job deploy và có thể yêu cầu phê duyệt.
- Deploy bằng tag bất biến (SHA của commit), không dùng `latest`. Khi đó rollback chỉ là **Operate → Environments → Rollback environment** cạnh một lần deploy thành công trước đó, thao tác này chạy lại đúng job deploy đó với tag image của nó. Cách này chỉ hoạt động khi job deploy tự chứa đủ mọi bước; nếu plan và apply nằm ở các job khác nhau (ví dụ Terraform), phải tự chạy các job đó.
- Giữ `interruptible: false` cho job deploy, để auto-cancel không bao giờ dừng một lần deploy giữa chừng.

## Làm pipeline nhanh hơn

- Dùng `needs:` để job không phải chờ cả stage.
- Cache dependency theo lockfile, và giữ cache nhỏ.
- Bật **auto-cancel redundant pipelines** và đặt `interruptible: true` cho job, để lần push mới huỷ pipeline cũ.
- Bỏ qua việc không cần làm bằng `rules: changes`, và chia bộ test dài bằng `parallel:` hoặc `parallel: matrix`.
- Dùng image nhỏ, pull qua Dependency Proxy, và đừng upload artifacts lớn mà không ai tải về.

## Đi xa hơn

- **Tái sử dụng**: `include` (file trong repo, project khác, template), `extends`, `!reference`, và CI/CD component trên CI/CD Catalog.
- **Các loại pipeline và review app**: parent-child pipeline cho monorepo, multi-project pipeline, merge train cho branch main bận rộn, và một environment tạm cho mỗi merge request được dọn bởi `environment:on_stop`.
- **GitOps**: GitLab agent for Kubernetes, hoặc Flux và Argo CD, để cluster tự kéo trạng thái mong muốn thay vì CI đẩy vào.
- **Quét bảo mật**: các template SAST, secret detection, dependency scanning và container scanning của GitLab. **Mở rộng runner**: executor `docker-autoscaler` với plugin fleeting cho AWS, hoặc executor Kubernetes.
