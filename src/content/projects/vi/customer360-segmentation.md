---
title: Phân khúc khách hàng (Customer360)
summary: Dựng bộ dữ liệu Customer360 gồm khoảng 770 nghìn khách hàng từ hơn 1 triệu giao dịch, phân khúc khách hàng bằng RFM, IQR và ma trận BCG, kèm dashboard Power BI.
coverAlt: "Các nhóm RFM trên ma trận BCG: Champions 158K khách, chi tiêu trung bình 70K; Loyal 212K và 60K; New 136K và 16K; Lost 262K và 17K."
---

## Bài toán

Dữ liệu giao dịch cho biết khách đã mua gì, nhưng không cho biết khách hàng là ai. Tôi muốn có một góc nhìn cho từng khách hàng và cách chia nhóm khách hàng có ích.

## Tôi đã làm

- Xử lý hơn 1 triệu bản ghi giao dịch từ các bảng OLTP bằng SQL (join, subquery, window function), tổng hợp thành bộ dữ liệu OLAP cho phân tích Customer360 và Power BI.
- Chia nhóm khách hàng bằng RFM (recency, frequency, monetary), phương pháp IQR và ma trận BCG.
- Làm dashboard Power BI tương tác bằng DAX.

## Kết quả

Bộ dữ liệu Customer360 gồm khoảng 770 nghìn khách mua hàng từ tháng 6 đến tháng 8/2022, cùng dashboard cho thấy hành vi của khách hàng trong từng nhóm.
