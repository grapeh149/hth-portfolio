---
title: Dự đoán giá nhà tại TP.HCM
role: Trưởng nhóm
summary: Cào hơn 100.000 tin rao từ Nhà Tốt, huấn luyện mô hình đoán một căn nhà ở TP.HCM thuộc nhóm giá cao hay thấp, rồi đưa lên web app chạy trên AWS EC2.
coverAlt: "Ma trận nhầm lẫn của ba mức giá cao, thấp, trung bình trên 7.932 tin kiểm thử: độ chính xác 79%, F1 lần lượt 0,84, 0,82 và 0,71."
---

## Bài toán

Đoán khoảng giá của một căn nhà ở TP.HCM dựa trên đặc điểm của nó, dùng tin rao thật thay vì bộ dữ liệu mẫu.

## Tôi đã làm

- Cào hơn 100.000 tin rao từ Nhà Tốt bằng Selenium và Python.
- Làm sạch dữ liệu bằng Pandas và Google Sheets, tạo thêm feature để mô hình tốt hơn.
- Huấn luyện mô hình phân loại bằng Scikit-learn với vị trí, diện tích, tiện ích và các đặc điểm khác.
- Đưa mô hình lên web app chạy trên AWS EC2 để mọi người thử dự đoán trực tiếp.

## Kết quả

Độ chính xác chung 79%, F1 là 0.84 với nhóm giá cao và 0.82 với nhóm giá thấp. Tôi là trưởng nhóm.
