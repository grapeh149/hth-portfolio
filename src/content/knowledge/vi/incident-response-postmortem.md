---
title: "Xử lý sự cố và postmortem: mức độ nghiêm trọng, mười lăm phút đầu, các vai trò, giao tiếp, và học hỏi mà không đổ lỗi"
summary: Cách điều hành một sự cố để nó kết thúc nhanh hơn, từ tuyên bố sự cố và đặt mức độ, giảm thiểu thiệt hại trước khi tìm nguyên nhân gốc, incident commander và các vai trò khác, những bản cập nhật người khác dùng được, giữ lại bằng chứng, cho tới postmortem không đổ lỗi với các việc cần làm thật sự được hoàn thành, và trực on-call một cách bền vững.
---

Dành cho kỹ sư trực on-call và trưởng nhóm muốn sự cố kết thúc nhanh hơn và ít xảy ra hơn; không cần công cụ gì. Các thực hành đi theo sách *Site Reliability Engineering* của Google (các chương "Managing Incidents" và "Postmortem Culture") và hướng dẫn xử lý sự cố công khai của PagerDuty, đọc lại tháng 11/2026 và điều chỉnh cho team nhỏ. Bài không có lệnh để chạy: các bước kỹ thuật cho từng tầng nằm ở [xử lý server Linux](/vi/knowledge/linux-server-essentials/#năm-phút-đầu-tiên-với-một-server-có-vấn-đề), [Kubernetes](/vi/knowledge/kubernetes-essentials/#khi-pod-không-chạy), [mạng](/vi/knowledge/networking-fundamentals/#debug-theo-từng-tầng) và [nginx 502/504](/vi/knowledge/nginx-reverse-proxy/#khi-có-sự-cố-mã-trạng-thái-và-dòng-log-tương-ứng).

## Hình dạng của một sự cố

```plaintext
    bắt đầu   cảnh báo   ack tuyên bố   giảm thiểu   kết thúc
 ──────┬──────────┬───────┬──────┬───────────┬───────────┬────▶
       │◀ detect ▶│
       │◀────── thời gian giảm thiểu ───────▶│
       │◀───────────── thời gian của sự cố ─────────────▶│
```

- **Phát hiện (detect)** là khoảng từ lúc người dùng bị ảnh hưởng tới lúc có người được báo; khoảng này dài nghĩa là thiếu giám sát, và bản thân điều đó đã là lý do để viết postmortem.
- **Đã giảm thiểu** nghĩa là người dùng không còn bị ảnh hưởng, dù chưa biết nguyên nhân. **Đã kết thúc** nghĩa là tình trạng đó đã giữ ổn và các biện pháp tạm thời đã được nắm rõ. Phần còn lại của bài là cách thu ngắn từng khoảng, rồi làm cho sự cố tiếp theo khó xảy ra hơn.

## Thế nào là sự cố, và nghiêm trọng tới đâu

Sự cố là bất cứ điều gì gây hại cho người dùng hoặc đặt dữ liệu vào rủi ro và cần phối hợp xử lý ngay. Mức độ nghiêm trọng mô tả **tác động**, không phải nguyên nhân hay độ khó của việc sửa:

| Mức | Tác động | Cách phản ứng |
|---|---|---|
| SEV1 | Dịch vụ cốt lõi sập, hoặc mất hay lộ dữ liệu của nhiều người dùng | Gọi người ngay, có incident commander, cập nhật mỗi 30 phút, status page |
| SEV2 | Tính năng lớn hỏng hoặc suy giảm nặng, hoặc một nhóm người dùng bị chặn hoàn toàn | Gọi người, có incident commander, cập nhật đều đặn |
| SEV3 | Tính năng nhỏ hỏng, có cách đi vòng, ít người dùng bị ảnh hưởng | Xử lý trong giờ làm việc, tạo ticket |
| SEV4 | Lỗi giao diện hoặc chỉ ảnh hưởng nội bộ | Đưa vào backlog bình thường |

- **Tuyên bố sớm, hạ mức sau.** Gọi một SEV2 rồi hoá ra là SEV3 tốn vài phút chú ý; một giờ sau mới phát hiện đó là SEV1 thì tốn hơn nhiều.
- Viết định nghĩa ra kèm ví dụ từ chính hệ thống của bạn, để người trực lúc 3 giờ sáng không phải tự phán đoán một mình.

## Mười lăm phút đầu tiên

1. **Xác nhận (acknowledge)** cảnh báo, để hệ thống không leo thang gọi người tiếp theo.
2. **Đánh giá tác động**: cái gì hỏng, với ai, từ lúc nào. Xem dashboard và tỉ lệ lỗi trước, giả thuyết để sau.
3. **Tuyên bố** sự cố kèm mức độ, và mở một kênh riêng (ví dụ `#inc-2026-11-22-checkout`). Mọi thứ về sự cố đều nằm ở đó.
4. **Chỉ định incident commander**, kể cả nếu tạm thời là chính bạn.
5. **Gửi bản cập nhật đầu tiên**, dù chỉ ghi "đang điều tra".
6. **Giảm thiểu trước khi tìm nguyên nhân gốc.** Mục tiêu là chặn thiệt hại, chưa phải hiểu nó.
7. **Giữ lại bằng chứng** trước khi nó biến mất: log của container vừa crash, trạng thái của pod đang lỗi, heap dump, nguyên văn thông báo lỗi.

Thứ tự ưu tiên trong sách SRE tóm gọn tất cả: *cầm máu, khôi phục dịch vụ, và giữ lại bằng chứng để tìm nguyên nhân gốc*.

## Giảm thiểu trước

Hỏi **"cái gì đã thay đổi?"** đầu tiên. Phần lớn sự cố xảy ra sau một thay đổi: một lần deploy, đổi cấu hình, bật feature flag, thay đổi hạ tầng, chứng chỉ hết hạn, cron job, traffic tăng vọt, dịch vụ phụ thuộc gặp sự cố. Rồi chọn đòn bẩy an toàn nhanh nhất:

| Đòn bẩy | Khi nào |
|---|---|
| Rollback lần deploy hoặc thay đổi cấu hình gần nhất | Sự cố bắt đầu ngay sau một thay đổi. Rollback thường nhanh và an toàn hơn sửa tiến |
| Tắt feature flag | Đường code mới nằm sau một flag |
| Failover hoặc rút một instance, zone, region đang hỏng | Vấn đề chỉ nằm ở một chỗ |
| Thêm tài nguyên | Bão hoà: CPU, connection, độ sâu hàng đợi |
| Bỏ bớt hoặc giới hạn tải, chặn traffic lạm dụng | Một đợt tăng đột biến hoặc tấn công đang đè bẹp hệ thống |
| Restart | Cách cuối cùng, sau khi đã ghi lại trạng thái; restart xoá bằng chứng và thường chỉ hoãn vấn đề lại |

Một biện pháp giúp câu thêm thời gian là một thành công, kể cả khi chưa rõ nguyên nhân gốc. Ghi lại mọi thứ đã thử vào kênh, kèm thời gian.

## Các vai trò

| Vai trò | Làm | Không làm |
|---|---|---|
| **Incident commander (IC)** | Chịu trách nhiệm cả sự cố: đặt ưu tiên, giao việc, quyết định, đảm bảo các bản cập nhật được gửi. Giữ mọi vai trò chưa giao cho ai | Tự debug. IC giữ bức tranh tổng thể; khi IC bắt đầu đọc log, không còn ai cầm lái |
| **Ops / chuyên gia (SME)** | Điều tra và thay đổi hệ thống, báo lại mình làm gì và tìm thấy gì | Thực hiện những thay đổi không ai khác biết |
| **Phụ trách giao tiếp** | Viết cập nhật cho các bên liên quan và status page | Suy đoán nguyên nhân ở nơi công khai |
| **Scribe** | Giữ dòng thời gian có mốc giờ của các phát hiện, quyết định và hành động | |

Trong team nhỏ, một người thường giữ vài vai trò, và với sự cố nhỏ như vậy là ổn. Ngay khi sự cố là SEV1 hoặc kéo dài, ít nhất hãy tách IC khỏi người trực tiếp thao tác. Bàn giao rõ ràng ("Giờ bạn là IC; tình hình hiện tại là…"), và cho người nghỉ luân phiên trong các sự cố dài trước khi họ kiệt sức.

## Giao tiếp mà người khác dùng được

Cập nhật được gửi theo nhịp cố định (mỗi 30 phút với SEV1 và SEV2) kể cả khi không có gì mới, vì im lặng khiến ai cũng bắt đầu tự điều tra ngay trong kênh của bạn.

```text
[SEV2] Lỗi thanh toán: cập nhật 3 (14:35 ICT)
Tác động: khoảng 8% request thanh toán lỗi 502 từ 14:05. Các trang khác bình thường.
Tình trạng: đã rollback bản 1.42.0 lúc 14:30; tỉ lệ lỗi đang giảm.
Tiếp theo: xác nhận đã hồi phục, giữ chặn bản 1.42.0 cho tới khi rõ nguyên nhân.
Cập nhật kế tiếp: 15:05, hoặc sớm hơn nếu có thay đổi.
IC: <tên> · Kênh: #inc-2026-11-22-checkout
```

- Nói người dùng đang gặp gì, bằng con số, và mình đang làm gì, không phải mình cảm thấy thế nào.
- Cập nhật cho khách hàng (status page) ngắn hơn và không có chi tiết nội bộ hay phỏng đoán nguyên nhân.
- Đừng bao giờ ước lượng thời gian sửa xong khi chưa có cơ sở; thay vào đó hãy hẹn thời điểm cập nhật kế tiếp.

## Kết thúc sự cố

- Đóng sự cố khi tác động đã hết **và** đã hết được một thời gian (ví dụ tỉ lệ lỗi và độ trễ về bình thường trong 30 phút), không phải khi biểu đồ đầu tiên vừa chuyển xanh.
- Gửi thông báo kết thúc kèm thời lượng và tác động, và báo rằng sẽ có postmortem.
- Mở ngay các ticket theo dõi: gỡ các biện pháp tạm thời, viết postmortem, xử lý những thứ rủi ro còn để lại.

## Postmortem không đổ lỗi

Những lý do thường gặp để viết postmortem, theo sách SRE: người dùng thấy dịch vụ ngừng hoặc suy giảm quá một ngưỡng, **bất kỳ** việc mất dữ liệu nào, người trực phải can thiệp như rollback hay chuyển hướng traffic, thời gian xử lý vượt một ngưỡng, và **giám sát thất bại** (người dùng hoặc con người phát hiện trước cả cảnh báo). Hãy thống nhất các ngưỡng này trước khi cần tới.

**Không đổ lỗi (blameless)** nghĩa là postmortem tìm các nguyên nhân góp phần trong hệ thống và quy trình mà không quy lỗi cho một người hay một team. Người ta hành động dựa trên thông tin và công cụ họ có lúc đó; nếu sai lầm của một người có thể đánh sập production, câu hỏi thật sự là vì sao hệ thống cho phép điều đó. Đổ lỗi khiến người ta giấu chi tiết, và postmortem lần sau học được ít hơn.

Một cấu trúc dùng tốt:

```text
Tiêu đề, ngày, người viết, mức độ, trạng thái (nháp / đã review / đã xong việc cần làm)

Tóm tắt              Ba câu: chuyện gì xảy ra, tác động, đã xử lý thế nào.
Tác động             Ai bị ảnh hưởng, bao nhiêu, trong bao lâu, mất dữ liệu, tiền, phần SLO budget đã dùng.
Dòng thời gian       Các sự kiện có mốc giờ: tín hiệu đầu tiên, phát hiện, leo thang, phát hiện chính,
                     giảm thiểu, khắc phục. Ghi cả độ trễ phát hiện (bắt đầu -> cảnh báo đầu tiên).
Nguyên nhân gốc và   Điều gì gây ra chuyện này, và điều gì làm nó tệ hơn hoặc lâu hơn. Thường có
các yếu tố góp phần  nhiều yếu tố, không phải một "nguyên nhân gốc" duy nhất.
Điều làm tốt         Tiếp tục làm.
Điều chưa tốt        Không nêu tên người.
Chỗ đã may mắn       Những thứ vào một ngày khác có thể làm mọi chuyện tệ hơn.
Việc cần làm         Mỗi việc có người phụ trách, mức ưu tiên và hạn chót, gắn nhãn
                     ngăn ngừa / phát hiện / giảm thiểu.
```

- **Viết trong vài ngày**, khi trí nhớ còn mới, dựa trên dòng thời gian của scribe và lịch sử kênh.
- **Hỏi "vì sao" nhiều lần**, nhưng đừng ép thành một chuỗi duy nhất; "5 whys" hay dừng ở hành động đầu tiên của con người. Hãy tìm nhiều yếu tố góp phần: thiếu test, một cảnh báo chưa tồn tại, runbook viết sai, deploy không có canary.
- **Việc cần làm tốt thì cụ thể và có người nhận**: "Cảnh báo khi tỉ lệ lỗi thanh toán > 2% trong 5 phút (người phụ trách, hạn chót)", không phải "cải thiện giám sát". Ưu tiên những cách sửa khiến sai lầm không thể xảy ra hơn là "cẩn thận hơn".
- **Review cùng nhau**, rồi công bố rộng rãi. Theo dõi các việc cần làm tới khi xong; một postmortem sáu tháng sau vẫn còn việc chưa làm là lời hứa rằng sự cố sẽ lặp lại.

## Trực on-call một cách bền vững

- **Mỗi lần bị gọi phải là việc cần hành động và gấp.** Review cảnh báo hằng tuần; xoá hoặc hạ mức những cảnh báo đã kêu mà không ai cần làm gì ([cảnh báo đáng tin](/vi/knowledge/prometheus-grafana-loki/#giám-sát-cái-gì)).
- **Mỗi cảnh báo có link tới runbook**: nó nghĩa là gì, kiểm thế nào, giảm thiểu ra sao, leo thang cho ai.
- **Chính sách leo thang** quyết định ai bị gọi tiếp theo nếu không ai xác nhận trong vài phút.
- **Bàn giao giữa các ca** gồm các sự cố đang mở, thay đổi gần đây và những thứ đang chập chờn.
- Theo dõi số lần bị gọi mỗi ca và thời gian xác nhận. Một vòng trực đêm nào cũng bị gọi sẽ làm người ta kiệt sức và chậm hơn đúng lúc quan trọng.

## Luyện tập

- **Tabletop exercise**: đi qua một kịch bản ("database chính mất rồi") trong một buổi họp, dùng runbook thật.
- **Game day**: cố ý làm hỏng một thứ trong môi trường an toàn và chạy toàn bộ quy trình xử lý sự cố.
- **Luân phiên vai trò incident commander**, để quy trình không phụ thuộc vào một người.

## Khi chính việc xử lý sự cố trục trặc

| Triệu chứng | Nguyên nhân | Cách xử lý |
|---|---|---|
| Ai cũng đang debug, chưa ai gửi cập nhật | Không có incident commander | Chỉ định một người, kể cả tạm thời; IC thôi debug |
| Hai người cùng đổi production một lúc và tình hình tệ hơn | Không ai điều phối thay đổi | Mọi thay đổi đi qua IC và được báo trong channel trước |
| Các bên liên quan liên tục hỏi "có gì mới chưa?" trong channel sự cố | Cập nhật không đều hoặc không có | Nhịp cập nhật cố định, đăng ở một channel riêng cho các bên liên quan |
| Sự cố đóng rồi, một giờ sau lại xảy ra | Đóng ngay khi biểu đồ đầu tiên xanh lại | Chỉ đóng sau một khoảng ổn định, và giữ biện pháp giảm thiểu tới khi bản sửa được deploy |
| Cùng sự cố đó lặp lại vài tháng sau | Action item của postmortem không bao giờ được làm | Mỗi action item có người phụ trách và hạn, được theo dõi tới khi đóng |
| Người trực on-call kiệt sức và phản ứng chậm | Quá nhiều lần gọi mà không cần làm gì | Rà cảnh báo hằng tuần; xoá hoặc hạ mức các cảnh báo không ai cần xử lý |

## Đi xa hơn

- **SLO và error budget** quyết định suy giảm nào là sự cố và các lần release được phép chấp nhận bao nhiêu rủi ro.
- Các chương "Being On-Call", "Managing Incidents" và "Postmortem Culture" trong sách SRE, và hướng dẫn xử lý sự cố mở của PagerDuty (response.pagerduty.com).
- Công cụ quản lý sự cố (incident.io, FireHydrant, PagerDuty, Grafana IRM) tự động hoá kênh, vai trò, dòng thời gian và status page khi bản thân quy trình đã chạy tốt.
- Cộng đồng "Learning from Incidents" để đi xa hơn việc tìm nguyên nhân gốc, hướng tới hiểu công việc thực sự diễn ra thế nào.
