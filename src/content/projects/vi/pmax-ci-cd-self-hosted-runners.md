---
title: CI/CD tự host cho các nền tảng nội bộ của PMAX
summary: GitLab Runner tự host và pipeline build, đẩy image, deploy các service staging của bốn nền tảng nội bộ, rút thời gian release từ khoảng 20 phút còn khoảng 5 phút.
metric:
  value: "20 → 5 phút"
  label: "mỗi lần release staging, trước → sau"
tagline: "GitLab Runner tự dựng: build, push và deploy bốn nền tảng nội bộ lên staging."
coverAlt: "Sơ đồ: CreativeOS, MediaOS, CompanyOS và FinOS cùng dùng một GitLab Runner tự dựng, build có Docker layer cache, push lên AWS ECR rồi deploy lên staging. Hai thanh bên dưới so khoảng 20 phút làm tay với khoảng 5 phút qua pipeline."
---

## Bối cảnh

PMAX có bốn nền tảng nội bộ: CreativeOS, MediaOS, CompanyOS và FinOS. Bản staging được build bằng tay, còn runner dùng chung của GitLab bị giới hạn số phút CI và không giữ được Docker cache giữa các lần chạy pipeline.

## Cách hoạt động

```plaintext
merge
  │
  ▼
GitLab CI ── runner tự host (Linux VPS / AWS Lightsail)
  │          Docker executor + Docker layer cache
  ├─► docker build
  ├─► docker push ──► AWS ECR
  └─► deploy ──► staging
```

## Quyết định và lý do

- **Runner tự host thay cho runner dùng chung của GitLab.** Pipeline có tài nguyên build do mình kiểm soát, không phải canh hạn mức phút CI, và Docker layer được giữ lại trên runner giữa các lần chạy.
- **Docker executor.** Mỗi job chạy trong một container mới, nên bản build của service này không để lại file hay công cụ cho service sau, trong khi image layer trên máy vẫn được dùng lại.
- **Mọi service chung một dạng pipeline.** Build, đẩy lên AWS ECR, deploy: cùng ba bước cho cả bốn nền tảng, nên việc duy nhất còn làm tay là merge.
- **Viết runbook trước khi cần đến.** Deploy, rollback và khôi phục Runner được ghi lại bằng tiếng Anh, để người trực cứ làm theo các bước là dựng lại được runner hoặc rollback được bản release.
- **Cả phần rìa.** Bản ghi DNS, TLS và cấu hình proxy nằm trên Cloudflare; việc lặp lại trên server và khi deploy được viết thành script Bash thay vì làm tay.

## Kết quả

- Mỗi lần release mất **khoảng 5 phút thay vì khoảng 20 phút**.
- Không ai phải build image staging bằng tay nữa: merge là deploy.
- Việc build chạy trên tài nguyên mình kiểm soát, có cache layer và không bị giới hạn phút.
