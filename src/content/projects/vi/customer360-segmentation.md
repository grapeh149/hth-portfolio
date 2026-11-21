---
title: Phân khúc khách hàng (Customer360)
summary: Dựng bộ dữ liệu Customer360 từ hơn 700 nghìn giao dịch, phân khúc khách hàng bằng RFM, IQR và ma trận BCG, kèm dashboard Power BI.
---

## Bài toán

Dữ liệu giao dịch cho biết khách đã mua gì, nhưng không cho biết khách hàng là ai. Tôi muốn có một góc nhìn cho từng khách hàng và cách chia nhóm khách hàng có ích.

## Tôi đã làm

- Xử lý hơn 700 nghìn bản ghi giao dịch từ các bảng OLTP bằng SQL (join, subquery, window function), tổng hợp thành bộ dữ liệu OLAP cho phân tích Customer360 và Power BI.
- Chia nhóm khách hàng bằng RFM (recency, frequency, monetary), phương pháp IQR và ma trận BCG.
- Làm dashboard Power BI tương tác bằng DAX.

## Kết quả

Bộ dữ liệu Customer360 và dashboard cho thấy hành vi của khách hàng trong từng nhóm.
