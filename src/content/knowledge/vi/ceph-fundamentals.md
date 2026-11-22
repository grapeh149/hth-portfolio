---
title: "Ceph cho người vận hành: kiến trúc, pool và placement group, đọc trạng thái health, dung lượng, và bảo trì an toàn"
summary: Ceph lưu dữ liệu ra sao với RADOS, CRUSH và placement group, size và min_size thực sự làm gì (kèm một lần ghi bị chặn có chủ đích), replication so với erasure coding, cách đọc health và trạng thái PG, các ngưỡng dung lượng làm dừng ghi, bảo trì mà không gây cơn bão rebalance, và những nguyên tắc thiết kế giữ cụm luôn khoẻ.
---

Các lệnh và output trong bài lấy từ một cụm demo Ceph 19 (Squid) một node chạy trong container; các giá trị mặc định và hành vi mới hơn được đối chiếu với tài liệu Ceph hiện hành, vốn áp cho Ceph 21 (Umbrella, phát hành tháng 10/2026) và 20 (Tentacle). Squid hết vòng đời ngày 2/12/2026, nên các cụm còn ở bản 19 nên lên kế hoạch nâng cấp. Phần lưu trữ căn bản bên dưới (IOPS, RAID, block so với file so với object) xem ở [Storage căn bản](/vi/knowledge/storage-fundamentals/).

## Ceph được xây dựng thế nào

- **RADOS** là lõi: một kho object phân tán. Mọi thứ khác đều dựng trên nó.
- **OSD** (object storage daemon), thường mỗi ổ một OSD, lưu dữ liệu, nhân bản sang OSD khác, và khôi phục dữ liệu khi một ổ hay một máy hỏng.
- **MON** (monitor) giữ các bản đồ cụm chính thức và phải tạo thành đa số (quorum). Chạy 3 hoặc 5 cái, không bao giờ là số chẵn, trên các máy khác nhau.
- **MGR** (manager) chạy dashboard, metric, PG autoscaler, balancer và orchestrator (cephadm).
- Ba giao diện trên RADOS: **RBD** (thiết bị block cho VM và volume Kubernetes), **CephFS** (filesystem POSIX, với daemon **MDS** cho metadata) và **RGW** (gateway object tương thích S3 và Swift).
- **CRUSH** là thuật toán tính ra dữ liệu nằm ở đâu từ bản đồ cụm. Không có bảng tra cứu trung tâm: client tự tính vị trí và nói chuyện thẳng với OSD, đó là điều giúp Ceph mở rộng được. Rule của CRUSH cũng áp đặt **failure domain**, ví dụ "không có hai bản sao nào trên cùng một máy".

## Pool, placement group và replication

Dữ liệu đi vào các **pool**. Một pool được chia thành các **placement group (PG)**, và CRUSH ánh xạ mỗi PG tới một tập OSD. Có thể xem cả chuỗi đó cho một object:

```bash
ceph osd pool create app-data
ceph osd pool application enable app-data rbd
rados -p app-data put greeting /tmp/hello.txt
ceph osd map app-data greeting
# osdmap e8 pool 'app-data' (1) object 'greeting' -> pg 1.e59e945d (1.0) -> up ([0], p0) acting ([0], p0)
```

Object được hash vào PG `1.0`, nằm trên OSD 0 (primary, `p0`). Với nhiều OSD hơn, `up` và `acting` sẽ liệt kê mỗi bản sao một OSD.

- **`size`** là số bản sao. **`min_size`** là số bản sao phải còn sẵn sàng để PG nhận I/O. Mặc định cho production là `size 3`, `min_size 2`.
- **PG autoscaler** (mặc định bật) tự điều chỉnh số PG của mỗi pool khi dữ liệu tăng; trong thử nghiệm nó tự nâng `app-data` từ 1 lên 32 PG. Giờ hiếm khi phải đặt số PG bằng tay.

### min_size làm gì, xem tận mắt

Cụm demo có một OSD nhưng pool muốn hai bản sao. Với `min_size 1`, I/O tiếp tục trên một bản sao duy nhất:

```text
1 pgs: 1 active+undersized+degraded; ... 1/2 objects degraded (50.000%)
```

Với `min_size 2`, PG không còn `active`, và **thao tác ghi bị chặn** cho tới khi có lại đủ bản sao:

```text
$ ceph osd pool set app-data min_size 2
1 pgs: 1 undersized+degraded+peered; ...
$ timeout 10 rados -p app-data put second /tmp/hello.txt
rados put exit code: 124 (124 = blocked until timeout)
```

Đó chính là mục đích của `min_size`: Ceph thà dừng I/O còn hơn nhận một lần ghi chỉ tồn tại ở một nơi. Đừng bao giờ chạy production với `min_size 1` trên pool `size 2` hay `size 3` để "giữ cho hệ thống chạy"; chỉ cần thêm một sự cố trong khoảng thời gian đó là mất các lần ghi.

### Replication hay erasure coding

| | Replicated (size 3) | Erasure coded (k=4, m=2) |
|---|---|---|
| Dung lượng thô cho 1 TB dữ liệu | 3 TB | 1,5 TB |
| Chịu được | 2 sự cố | 2 sự cố (m) |
| Chi phí ghi | Thấp | Tốn CPU và độ trễ hơn; ghi một phần nhỏ rất tốn kém |
| Số failure domain tối thiểu | 3 | 6 (k + m) |
| Hợp với | RBD cho database và VM, metadata của CephFS, mọi thứ nhạy với độ trễ | Dữ liệu object của RGW, backup, dữ liệu lạnh lớn |

```bash
ceph osd erasure-code-profile set k4m2 k=4 m=2 crush-failure-domain=host
ceph osd erasure-code-profile get k4m2
```

Với `crush-failure-domain=host`, profile k=4, m=2 cần ít nhất sáu máy. Trên bản demo Ceph 19, profile dùng `plugin=jerasure`; tài liệu hiện hành cho thấy profile erasure coding mặc định là `k=2 m=2` với `plugin=isa`, và Ceph 21 đã deprecate hai plugin SHEC và CLAY.

## Đọc trạng thái health

```bash
ceph -s                 # trạng thái tổng: health, daemon, tóm tắt PG, I/O
ceph health detail      # từng cảnh báo kèm mã và các đối tượng liên quan
ceph osd tree           # cây CRUSH: root > host > osd, kèm up/down và weight
ceph pg stat            # trạng thái PG trên một dòng
ceph pg dump_stuck      # các PG kẹt ở trạng thái chưa clean
ceph crash ls           # các lần daemon crash gần đây (ceph crash info <id> để xem chi tiết)
```

Health là `HEALTH_OK`, `HEALTH_WARN` hoặc `HEALTH_ERR`, và mỗi cảnh báo có một mã để tra cứu. Cụm demo khởi đầu với:

```text
HEALTH_WARN OSD count 1 < osd_pool_default_size 2
[WRN] TOO_FEW_OSDS: OSD count 1 < osd_pool_default_size 2
```

Trạng thái PG, từ tốt tới đáng lo:

| Trạng thái | Ý nghĩa |
|---|---|
| `active+clean` | Đủ mọi bản sao và nhất quán. Đích cần đạt |
| `undersized` | Số bản sao ít hơn `size` (một OSD đang down hoặc không đủ failure domain) |
| `degraded` | Một số object có ít bản sao hơn mức cần; quá trình recovery sẽ sửa |
| `recovering`, `backfilling`, `remapped` | Dữ liệu đang được chép để khôi phục độ dư thừa hoặc cân bằng lại; sẽ có thêm tải |
| `peered` mà không có `active` | Ít hơn `min_size` bản sao sẵn sàng: **I/O tới PG này bị chặn** |
| `inconsistent` | Một lần scrub phát hiện các bản sao khác nhau. Tìm hiểu nguyên nhân (thường là ổ hỏng; xem `dmesg` và SMART) trước khi chạy `ceph pg repair` |
| `stale` | Các OSD phụ trách không còn báo cáo; trạng thái của PG không rõ |
| `down`, `incomplete` | Ceph không tìm đủ lịch sử hay bản sao để đưa PG lên. Dừng lại và điều tra cẩn thận; đây là chỗ mất dữ liệu xảy ra |

Cảnh báo **slow ops** (`SLOW_OPS`) nghĩa là request phải chờ quá lâu trên một OSD, thường do ổ quá tải hoặc sắp hỏng, hoặc mạng giữa các OSD có vấn đề.

## Dung lượng

```bash
ceph df          # dung lượng thô, và STORED, USED, MAX AVAIL của từng pool
ceph osd df      # mức dùng của từng OSD; tìm những OSD lệch hẳn
ceph balancer status
```

- **Các ngưỡng** (mặc định, lấy từ OSD map): **nearfull ở 85%** (cảnh báo), **backfillfull ở 90%** (không chuyển thêm dữ liệu lên OSD đó), **full ở 95%** (ngừng ghi vào các pool liên quan). Chỉ cần một OSD đầy là đủ làm dừng ghi, nên việc dùng lệch giữa các OSD rất quan trọng.
- **`MAX AVAIL` của từng pool** đã tính tới replication hoặc erasure coding, và tới OSD đầy nhất mà pool dùng. Đó là con số cần theo dõi, không phải dung lượng thô còn trống.
- **Chừa chỗ để khôi phục.** Với ba máy, mất một máy nghĩa là dữ liệu của nó phải được tạo lại trên hai máy còn lại. Nếu không đủ chỗ, recovery sẽ kẹt ở `backfill_toofull`. Với cụm nhỏ, nên giữ mức dùng thô dưới khoảng 70%.
- Module **balancer** (mặc định bật) cân đều PG giữa các OSD. Chênh lệch lớn trong `ceph osd df` thường nghĩa là sai weight của CRUSH hoặc các ổ có dung lượng quá khác nhau.

## Bảo trì mà không gây cơn bão rebalance

Khi một OSD down quá 10 phút (giá trị mặc định của `mon_osd_down_out_interval`), Ceph đánh dấu nó là **out** và bắt đầu chép dữ liệu của nó sang chỗ khác. Với lần reboot có kế hoạch, đó là việc thừa và gây thêm tải.

```bash
ceph osd set noout          # OSD bị down sẽ không bị đánh dấu out
# ... reboot hoặc bảo trì một máy, chờ các OSD của nó lên lại
ceph -s                     # chờ mọi PG active+clean rồi mới sang máy tiếp theo
ceph osd unset noout
```

- Với cephadm, `ceph orch host maintenance enter <host>` và `ceph orch host maintenance exit <host>` làm điều tương tự cho một máy và dừng các daemon của nó một cách gọn gàng.
- **Mỗi lần một failure domain.** Đừng bao giờ hạ máy thứ hai khi PG vẫn đang khôi phục từ máy thứ nhất.
- **Thay ổ hỏng** (cephadm): `ceph orch osd rm <id> --replace` rút dữ liệu khỏi OSD và giữ lại ID của nó cho ổ mới. Lệnh này không hỏi xác nhận.
- **Nâng cấp** với cephadm: `ceph orch upgrade start --ceph-version <phiên bản>` nâng cấp các daemon theo thứ tự an toàn; health sẽ ở `HEALTH_WARN` trong lúc nâng cấp. Đọc release notes trước: có bản đổi giá trị mặc định hoặc deprecate tính năng.

## Sử dụng storage

```bash
# Block (RBD)
rbd create app-data/vol1 --size 1G
rbd info app-data/vol1                     # kích thước, tính năng (layering, exclusive-lock, object-map...)
rbd snap create app-data/vol1@before-upgrade
rbd snap ls app-data/vol1
```

- Volume **RBD** được VM (OpenStack, Proxmox, libvirt) và Kubernetes dùng qua driver **Ceph CSI**, thường được triển khai bằng **Rook**. Mỗi lúc chỉ nên có một client map volume ở chế độ đọc ghi.
- **CephFS** cho một filesystem POSIX dùng chung; `ceph fs status` cho xem trạng thái MDS và các client.
- **RGW** cung cấp S3: tạo user bằng `radosgw-admin user create`, rồi dùng bất kỳ client S3 nào. Bucket policy, versioning và lifecycle rule hoạt động như trên S3 với các trường hợp thông dụng.

## Nguyên tắc thiết kế ngăn được phần lớn vấn đề

- **Số failure domain ít nhất bằng số bản sao**: ba máy cho `size 3`, sáu máy cho k=4, m=2 với failure domain là host, cộng dung lượng dư để khôi phục khi mất một máy.
- **Số MON lẻ** (3 hoặc 5) trên các máy và nguồn điện khác nhau.
- **Mạng**: nhanh (25 GbE trở lên cho production), có dự phòng, và tốt nhất có một cluster network riêng cho lưu lượng replication và recovery. Sự cố mạng thường hiện ra dưới dạng slow ops và OSD lúc lên lúc xuống.
- **Ổ đĩa**: đưa ổ trực tiếp cho hệ điều hành (HBA hoặc JBOD, không dùng RAID controller); với HDD, đặt DB/WAL của BlueStore lên SSD hoặc NVMe. Tránh trộn các ổ dung lượng quá khác nhau trong cùng một cây CRUSH.
- **Bộ nhớ**: mỗi OSD mặc định nhắm tới 4 GiB (`osd_memory_target`); tính RAM của máy theo số OSD cộng thêm phần dư.
- **Giám sát**: bật module Prometheus của MGR (`ceph mgr module enable prometheus`, cổng 9283) và cảnh báo theo trạng thái health, OSD gần đầy, OSD down, slow ops và PG không active ([Prometheus](/vi/knowledge/prometheus-grafana-loki/)).

## Đi xa hơn

- **Rook** để chạy Ceph trên Kubernetes, và Ceph CSI để dùng nó từ pod.
- **Nhiều site**: RGW multisite replication và RBD mirroring để khôi phục thảm hoạ giữa các cụm.
- **Tinh chỉnh hiệu năng**: device class của CRUSH (tách pool SSD và HDD), thiết lập BlueStore, và benchmark bằng `rados bench` cùng engine RBD của fio.
- **Crimson**, thế hệ OSD mới (tech preview), và gateway NVMe-oF để cung cấp RBD dưới dạng NVMe qua mạng.
- Các trang "Troubleshooting PGs" và "Health checks" trong tài liệu Ceph, giải thích từng mã health.
