---
title: Dự đoán giá nhà tại TP.HCM
role: Trưởng nhóm
summary: "Cào hơn 100.000 tin rao từ Nhà Tốt, làm sạch còn khoảng 31.700 tin, rồi dựng mô hình hai bước cho nhà ở TP.HCM: mạng nơ-ron xác định mức giá, sau đó hồi quy tuyến tính ước tính giá. Đưa lên web app trên AWS EC2."
coverAlt: "Ma trận nhầm lẫn của ba mức giá cao, thấp, trung bình trên 7.932 tin kiểm thử: độ chính xác 79%, F1 lần lượt 0,84, 0,82 và 0,71."
---

## Bài toán

Dự đoán giá một căn nhà ở TP.HCM dựa trên đặc điểm của nó, dùng tin rao thật thay vì bộ dữ liệu mẫu. Tin rao thật rất lộn xộn: người đăng bỏ trống thông tin, ghi giá hoặc kích thước vô lý, và một căn được đăng đi đăng lại nhiều lần.

## Tôi đã làm

- Cào hơn 100.000 tin rao từ Nhà Tốt bằng Selenium và Python.
- Làm sạch bằng Pandas và Google Sheets: đổi giá và kích thước về dạng số, tính lại diện tích từ ngang × dài, tách địa chỉ thành đường, phường, quận. Còn **31.727 tin** đủ tốt để huấn luyện.
- Gắn nhãn mỗi tin là thấp, trung bình hoặc cao. Ba lớp cân bằng, mỗi lớp 33–34%.
- **Bước 1, phân loại mức giá (TensorFlow/Keras).** Mạng nơ-ron truyền thẳng chọn mức thấp, trung bình hoặc cao từ 11 trường: loại nhà, diện tích, chiều ngang, chiều dài, số phòng ngủ, số phòng vệ sinh, số tầng, pháp lý, đường, phường và quận.
- **Bước 2, ước tính giá (Scikit-learn).** Hồi quy tuyến tính chỉ khớp trên các tin cùng quận và cùng mức giá ở bước 1, nên căn nhà được so với những căn tương tự thay vì cả thành phố. Scikit-learn cũng lo chuẩn hoá, mã hoá nhãn, chia tập và đánh giá.
- Đưa cả hai lên web app Flask chạy trên AWS EC2. Web hiện giá ước tính, mức giá, và khoảng giá của mức đó trong quận.

## Từ 100.000 tin còn 31.727

Khoảng hai phần ba dữ liệu thô không dùng được. Ví dụ quận Bình Tân:

| Bước | Số tin còn lại |
|---|---|
| Cào về | 11.836 |
| Bỏ tin thiếu thông tin | 7.176 |
| Giữ tin đọc được tên đường và có trong danh sách đường của quận | 6.128 |
| Bỏ biệt thự (quá ít để học) và tin có giá, ngang, dài, số tầng bất thường (ngoài 5 × IQR) | 5.520 |
| Bỏ tin trùng | 3.410 |

Riêng bước bỏ trùng đã loại 2.110 trên 5.520 tin. Nếu để lại, cùng một căn có thể nằm ở cả tập huấn luyện lẫn tập kiểm thử, làm độ chính xác trông cao hơn thực tế.

## Kết quả

Mô hình phân loại đạt **độ chính xác 79%** trên 7.932 tin kiểm thử (25% dữ liệu), F1 là 0,84 với mức cao, 0,82 với mức thấp và 0,71 với mức trung bình. Nó hiếm khi nhầm nhà rẻ thành nhà đắt hoặc ngược lại: 140 trong 1.650 lần đoán sai. Các lần sai còn lại đều dính tới mức trung bình, vốn nằm giữa hai mức kia. Tôi là trưởng nhóm.
