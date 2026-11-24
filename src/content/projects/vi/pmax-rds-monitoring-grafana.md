---
title: Giám sát PostgreSQL trên Amazon RDS bằng Grafana
summary: Dashboard Grafana cho Amazon RDS PostgreSQL dựng từ metric và log của CloudWatch, chạy thử trên staging trước khi đưa lên production.
tagline: "Dashboard Grafana cho RDS PostgreSQL: CPU, số kết nối, dung lượng, độ trễ và slow query."
coverAlt: "Sơ đồ: metric và log của Amazon RDS PostgreSQL vào CloudWatch rồi lên dashboard Grafana gồm CPU, số kết nối, dung lượng còn lại, độ trễ và truy vấn chậm. Các đường cong chỉ minh hoạ, không phải số liệu thật."
---

## Bối cảnh

Team cần một chỗ duy nhất để xem tình trạng các database PostgreSQL trên Amazon RDS: đang bận cỡ nào, còn bao nhiêu dung lượng, trả lời nhanh hay chậm, và query nào đang chậm.

## Cách hoạt động

```plaintext
Amazon RDS PostgreSQL (staging trước, rồi production)
  │  metric + log của database
  ▼
Amazon CloudWatch
  │
  ▼
Dashboard Grafana
  CPU · kết nối · dung lượng · độ trễ · slow query
```

| Tín hiệu | Cho biết điều gì |
|---|---|
| CPU | Instance đang bận cỡ nào |
| Số kết nối | Có bao nhiêu client đang kết nối, và con số đó có tăng mãi không |
| Dung lượng | Còn bao nhiêu chỗ trống trước khi đầy đĩa |
| Độ trễ | Đọc, ghi mất bao lâu |
| Slow query | Query nào chạy lâu nhất, lấy từ log của database |

## Quyết định và lý do

- **Lấy dữ liệu từ CloudWatch.** RDS là dịch vụ managed, không có server để cài agent, và vốn đã đẩy metric lên CloudWatch; log của database cũng đưa về đó, nên một nguồn là đủ cho cả hai.
- **Năm tín hiệu, không phải mọi metric.** Chúng trả lời đúng những câu hay gặp: có đang bận không, sắp đầy chưa, có chậm không, và query nào gây ra.
- **Staging trước.** Dashboard được dựng và kiểm tra trên database staging, khi số liệu hiện đúng mới đưa sang production.

## Kết quả

Team xem được CPU, số kết nối, dung lượng, độ trễ và slow query của các database PostgreSQL production ngay trên Grafana, bằng dashboard đã được kiểm chứng trên staging trước khi dùng thật.
