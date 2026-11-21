---
title: Hệ thống quản lý cơ sở thể thao
role: Trưởng nhóm / Quản lý dự án
summary: Quản lý đặt sân, lịch và khách hàng cho một cơ sở thể thao. Pipeline GitHub Actions tự chạy test, build image Docker và deploy frontend, backend lên Azure.
---

## Bài toán

Đồ án nhóm, có hạn nộp cố định. Nhóm muốn mỗi lần thay đổi đều được test và deploy theo cùng một cách, không làm tay.

## Tôi đã làm

- Làm trưởng nhóm kiêm PM: chia việc, quản lý repo và version control, họp tiến độ hằng tuần.
- Thiết kế schema quan hệ trên Azure SQL Server (thực thể, quan hệ, ràng buộc) cho đặt sân, xếp lịch và khách hàng.
- Dựng workflow GitHub Actions: chạy test JUnit, build image Docker cho frontend và backend, đẩy lên Azure Container Registry rồi deploy lên hai app Azure App Service.
- Viết test case cho các module backend chính dựa trên đặc tả chức năng, cùng tài liệu kỹ thuật: kiến trúc, thiết kế database, kiểm thử và chức năng.

```text
push ──► test JUnit 5 ──► docker build (frontend + backend) ──► Azure Container Registry
                                                                   │
                                    Azure App Service × 2  ◄───────┘
```

## Kết quả

Điểm đồ án 9.3/10.
