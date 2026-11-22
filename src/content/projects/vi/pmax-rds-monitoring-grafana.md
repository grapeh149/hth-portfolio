---
title: Giám sát PostgreSQL trên Amazon RDS bằng Grafana
summary: Dashboard Grafana cho Amazon RDS PostgreSQL dựng từ metric và log của CloudWatch, chạy thử trên staging trước khi đưa lên production.
---

## Mục tiêu

Cho team một chỗ duy nhất để xem tình trạng các database PostgreSQL trên Amazon RDS: đang bận cỡ nào, còn bao nhiêu dung lượng, trả lời nhanh hay chậm, và query nào đang chậm.

## Tôi đã làm

Tôi dựng dashboard **Grafana** cho Amazon RDS PostgreSQL từ metric và log của **CloudWatch**, tập trung vào những tín hiệu nói lên nhiều nhất về sức khoẻ của database:

| Tín hiệu | Cho biết điều gì |
|---|---|
| CPU | Instance đang bận cỡ nào |
| Số kết nối | Có bao nhiêu client đang kết nối, và con số đó có tăng mãi không |
| Dung lượng | Còn bao nhiêu chỗ trống trước khi đầy đĩa |
| Độ trễ | Đọc, ghi mất bao lâu |
| Slow query | Query nào chạy lâu nhất, lấy từ log của database |

Tôi dựng và kiểm tra dashboard trên database staging trước, khi số liệu hiện đúng mới đưa sang production.

## Kết quả

Team xem được CPU, số kết nối, dung lượng, độ trễ và slow query của các database PostgreSQL production ngay trên Grafana, bằng dashboard đã được kiểm chứng trên staging trước khi dùng thật.
