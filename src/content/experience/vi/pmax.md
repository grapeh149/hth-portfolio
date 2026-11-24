---
title: Kỹ sư DevOps
location: TP. Hồ Chí Minh
summary: Lo CI/CD, runner tự host, server và giám sát cho bốn nền tảng nội bộ của PMAX.
---

- Dựng và vận hành GitLab Runner tự host (Docker executor) trên Linux VPS và AWS Lightsail. Pipeline có máy build riêng, dùng được Docker layer cache và không còn bị giới hạn phút của shared runner.
- Viết và duy trì pipeline GitLab CI/CD (build image, đẩy lên AWS ECR, deploy) cho các service staging của CreativeOS, MediaOS, CompanyOS và FinOS. Merge xong là tự deploy, không phải build tay nữa; mỗi lần release từ khoảng 20 phút còn khoảng 5 phút.
- Quản lý DNS, TLS và proxy trên Cloudflare; viết script Bash cho các việc lặp lại trên server và khi deploy.
- Làm một Google Chat bot cho workspace công ty bằng Google Cloud API. Chỉ người có quyền mới ghi được dữ liệu vào database PostgreSQL trên AWS, mọi thao tác (ai, làm gì, kết quả) đều được ghi lại trên Google Sheets. Bot chạy trên AWS Lightsail.
- Làm dashboard Grafana cho Amazon RDS PostgreSQL từ metric và log CloudWatch (CPU, số kết nối, dung lượng, độ trễ, slow query), chạy thử trên staging rồi mới đưa lên production.
- Viết runbook và ghi chú sự cố bằng tiếng Anh cho deploy, rollback và khôi phục Runner.
