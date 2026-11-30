---
title: Hệ thống quản lý cơ sở thể thao
role: Trưởng nhóm / Quản lý dự án
summary: Quản lý đặt sân, lịch và khách hàng cho một cơ sở thể thao. Pipeline GitHub Actions tự chạy test, build image Docker và deploy frontend, backend lên Azure.
coverAlt: "Trang chủ của ứng dụng, bên dưới là pipeline GitHub Actions: test JUnit 5, docker build cho frontend và backend, Azure Container Registry, rồi hai App Service."
tagline: "App đặt sân có pipeline GitHub Actions tự test, build image Docker và deploy lên Azure."
---

## Bài toán

Đồ án nhóm, có hạn nộp cố định. Nhóm muốn mỗi lần thay đổi đều được test và deploy theo cùng một cách, không làm tay.

## Tôi đã làm

- Làm trưởng nhóm kiêm PM: chia việc, quản lý repo và version control, họp tiến độ hằng tuần.
- Thiết kế schema quan hệ trên Azure SQL Server (thực thể, quan hệ, ràng buộc) cho đặt sân, xếp lịch và khách hàng.
- Dựng workflow GitHub Actions: chạy test JUnit, build image Docker cho frontend và backend, đẩy lên Azure Container Registry rồi deploy lên hai app Azure App Service. Job sau chờ job trước, nên test hỏng là dừng release.
- Cho GitHub Actions đăng nhập Azure bằng **OIDC**, không phải lưu client secret trên GitHub; mỗi image gắn tag là **commit SHA** và App Service deploy đúng tag đó, nên bản đang chạy luôn truy được về một commit.
- Viết test case cho các module backend chính dựa trên đặc tả chức năng, cùng tài liệu kỹ thuật: kiến trúc, thiết kế database, kiểm thử và chức năng.

```plaintext
push
  │
  ▼
test JUnit 5
  │
  ▼
docker build (frontend + backend)
  │
  ▼
Azure Container Registry ──► Azure App Service × 2
```

## Luồng đặt sân

Mỗi đơn đi qua các trạng thái cố định. Chủ sân không cần trực: 00:01 mỗi ngày, một job tự xác nhận các đơn còn chờ từ những ngày trước.

![Luồng đặt sân. Khách chọn khung giờ, hệ thống kiểm tra còn trống: PENDING_PAYMENT. Trả tiền cọc qua VNPay thì sang PENDING_CONFIRM và chủ sân nhận thông báo. Chủ sân hoặc job lúc 00:01 chuyển sang CONFIRMED. Chủ sân check-in vào ngày đặt: CHECKED_IN, khách viết được đánh giá. Khách được huỷ cho tới khi check-in.](../../../assets/projects/sports-flow-vi-dark.png)
![Luồng đặt sân. Khách chọn khung giờ, hệ thống kiểm tra còn trống: PENDING_PAYMENT. Trả tiền cọc qua VNPay thì sang PENDING_CONFIRM và chủ sân nhận thông báo. Chủ sân hoặc job lúc 00:01 chuyển sang CONFIRMED. Chủ sân check-in vào ngày đặt: CHECKED_IN, khách viết được đánh giá. Khách được huỷ cho tới khi check-in.](../../../assets/projects/sports-flow-vi-light.png)

## Kết quả

Điểm đồ án 9.3/10.
