---
title: CI/CD tự host cho các nền tảng nội bộ của PMAX
summary: GitLab Runner tự host và pipeline build, đẩy image, deploy các service staging của bốn nền tảng nội bộ, rút thời gian release từ khoảng 20 phút còn khoảng 5 phút.
---

## Bài toán

PMAX có bốn nền tảng nội bộ: CreativeOS, MediaOS, CompanyOS và FinOS. Bản staging được build bằng tay, còn runner dùng chung của GitLab bị giới hạn số phút CI và không giữ được Docker cache giữa các lần chạy pipeline.

## Tôi đã làm

**Runner.** Tôi dựng GitLab Runner tự host (Docker executor) trên Linux VPS và AWS Lightsail. Pipeline có máy build riêng, Docker layer được cache giữa các lần chạy, và không còn phải canh hạn mức phút của runner dùng chung.

**Pipeline.** Service staging nào cũng đi qua đúng ba bước: build Docker image, đẩy lên AWS ECR, deploy. Việc duy nhất còn làm tay là merge.

```text
merge ──► GitLab CI trên runner tự host (Docker executor, layer cache)
             ├─► docker build
             ├─► docker push ──► AWS ECR
             └─► deploy ──► staging
```

**Xung quanh pipeline.** Tôi quản lý bản ghi DNS, TLS và cấu hình proxy trên Cloudflare, viết script Bash cho các việc lặp lại trên server và khi deploy.

**Vận hành.** Tôi viết runbook và ghi chú sự cố bằng tiếng Anh cho deploy, rollback và khôi phục Runner, để người trực cứ làm theo các bước là dựng lại được runner hoặc rollback được bản release.

## Kết quả

- Mỗi lần release mất **khoảng 5 phút thay vì khoảng 20 phút**.
- Không ai phải build image staging bằng tay nữa: merge là deploy.
- Việc build chạy trên tài nguyên mình kiểm soát, có cache layer và không bị giới hạn phút.
