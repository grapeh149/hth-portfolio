---
title: "Ceph cho người vận hành: kiến trúc, pool và placement group, đọc trạng thái health, dung lượng, và bảo trì an toàn"
summary: Ceph lưu dữ liệu ra sao với RADOS, CRUSH và placement group, size và min_size thực sự làm gì (kèm một lần ghi bị chặn có chủ đích), replication so với erasure coding, cách đọc health và trạng thái PG, các ngưỡng dung lượng làm dừng ghi, bảo trì mà không gây cơn bão rebalance, bảng triệu chứng → nguyên nhân, và những nguyên tắc thiết kế giữ cụm luôn khoẻ.
---

Dành cho người đang vận hành hoặc sắp tiếp quản một cụm Ceph; cần nắm phần nền trong [Storage căn bản](/vi/knowledge/storage-fundamentals/) (IOPS, RAID, block so với file so với object). Lệnh và output lấy từ một cụm demo Ceph 19.2 (Squid) một node chạy trong container, chạy lại ngày 2026-11-23. Ngày phát hành và giá trị mặc định mới được đối chiếu với tài liệu Ceph tháng 11/2026: Ceph 21 (Umbrella) ra ngày 2026-10-28, 20 (Tentacle) vẫn được hỗ trợ, và Squid dự kiến hết vòng đời ngày **2026-12-02**, nên cụm còn ở bản 19 cần lên kế hoạch nâng cấp. Lệnh cephadm (`ceph orch …`) cần một cụm do cephadm quản lý và không được chạy ở đây.

## Ceph được xây dựng thế nào

- **RADOS** là lõi: một kho object phân tán. Mọi thứ khác dựng trên nó.
- **OSD** (object storage daemon), thường mỗi ổ đĩa một OSD, lưu dữ liệu, replicate sang OSD khác, và khôi phục dữ liệu khi một ổ hay một host hỏng.
- **MON** (monitor) giữ bản đồ cụm chính thức và phải tạo thành đa số (**quorum**) mới hoạt động. Chạy 3 hoặc 5 MON trên các host khác nhau: 3 chịu được một MON hỏng, 5 chịu được hai, còn MON thứ tư không thêm gì so với ba.
- **MGR** (manager) chạy dashboard, metric, PG autoscaler, balancer và orchestrator (cephadm).
- Ba giao diện trên RADOS: **RBD** (thiết bị block cho VM và volume Kubernetes), **CephFS** (filesystem POSIX, có các daemon **MDS** lo metadata) và **RGW** (gateway object tương thích S3 và Swift).
- **CRUSH** là thuật toán tính ra dữ liệu nằm ở đâu từ bản đồ cụm. Không có bảng tra trung tâm: client tự tính vị trí và nói chuyện thẳng với OSD, nhờ vậy Ceph mở rộng được. Rule CRUSH còn bảo đảm **failure domain**, ví dụ "không có hai bản copy trên cùng một host".

```plaintext
 client (RBD, CephFS, RGW, librados)
   1. lấy bản đồ cụm từ các MON
   2. tên object ──hash──▶ PG 7.0
   3. CRUSH(PG 7.0, map) ──▶ [osd.7, osd.3, osd.12]
   4. nói chuyện thẳng với primary, osd.7
                     │
                     ▼
┌──────────┐    ┌──────────┐    ┌──────────┐
│ host A   │    │ host B   │    │ host C   │
│ osd.3  ◀─┼────┼─ osd.7  ─┼────┼▶ osd.12  │
│ (copy)   │    │ primary  │    │ (copy)   │
└──────────┘    └──────────┘    └──────────┘
 failure domain = host: mỗi host một bản copy; primary
 chỉ báo ghi xong khi mọi bản copy trong acting set đã
 có dữ liệu
```

Hãy hình dung một thư viện không có quầy tra cứu: ai cũng biết quy tắc biến tên sách thành số kệ, nên không ai phải xếp hàng ở quầy.

## Pool, placement group và replication

Dữ liệu được đưa vào **pool**. Mỗi pool chia thành các **placement group (PG)**, những nhóm object di chuyển và khôi phục cùng nhau, và CRUSH ánh xạ mỗi PG tới một tập OSD. Có thể xem toàn bộ chuỗi cho một object:

```bash
echo hello > /tmp/hello.txt
ceph osd pool create app-data
ceph osd pool application enable app-data rbd
rados -p app-data put greeting /tmp/hello.txt
ceph osd map app-data greeting
# osdmap e19 pool 'app-data' (7) object 'greeting' -> pg 7.e59e945d (7.0) -> up ([0], p0) acting ([0], p0)
```

Object được hash vào PG `7.0` (pool 7, PG 0), nằm trên OSD 0, cũng là primary (`p0`). Với nhiều OSD hơn, `up` và `acting` sẽ liệt kê mỗi bản copy một OSD.

- **`size`** là số bản copy. **`min_size`** là số bản copy phải có mặt thì PG mới nhận I/O. Mặc định có sẵn là `size 3` và `min_size 2`; container demo đặt `size 2`.
- **PG autoscaler** (bật sẵn) tự chỉnh số PG của từng pool khi dữ liệu tăng; trong lần thử nó nâng `app-data` từ 1 lên 32 PG chỉ sau vài giây. Giờ hiếm khi phải tự đặt số PG.

### min_size làm gì, xem tận mắt

Cụm demo có một OSD nhưng các pool muốn hai bản copy. Với `min_size 1`, I/O vẫn chạy trên một bản duy nhất:

```text
21 pgs: 11 active+undersized+degraded, 10 active+undersized; ... 218/436 objects degraded (50.000%)
```

Với `min_size 2`, PG không còn `active`, và **thao tác ghi bị chặn** cho tới khi đủ bản copy:

```text
$ ceph osd pool set app-data min_size 2
$ ceph health detail
    pg 7.0 is undersized+degraded+peered, acting [0]
$ timeout 10 rados -p app-data put second /tmp/hello.txt
[exit 124]          # 124 = bị timeout giết: lần ghi không bao giờ xong
```

Đó chính là ý nghĩa của `min_size`: Ceph thà dừng I/O còn hơn nhận một lần ghi chỉ tồn tại ở một nơi. Đừng bao giờ hạ nó xuống 1 trên pool `size 2` hay `size 3` để "giữ cho hệ thống chạy"; chỉ cần thêm một sự cố trong khoảng đó là mất các lần ghi.

### Replication hay erasure coding

**Erasure coding** chia mỗi object thành k mẩu dữ liệu cộng m mẩu parity, giống RAID 6 trải trên nhiều host; bất kỳ k mẩu nào trong k + m mẩu cũng dựng lại được object.

| | Replicated (size 3) | Erasure coded (k=4, m=2) |
|---|---|---|
| Dung lượng thô cho 1 TB dữ liệu | 3 TB | 1,5 TB |
| Chịu được | 2 sự cố | 2 sự cố (m) |
| Chi phí ghi | Thấp | Tốn CPU và độ trễ hơn; ghi nhỏ một phần rất đắt |
| Số failure domain tối thiểu | 3 | 6 (k + m) |
| Hợp với | RBD cho database và VM, metadata CephFS, mọi thứ nhạy độ trễ | Dữ liệu object của RGW, backup, dữ liệu lạnh lớn |

```bash
ceph osd erasure-code-profile set k4m2 k=4 m=2 crush-failure-domain=host
ceph osd erasure-code-profile get k4m2      # k=4, m=2, plugin=jerasure trên Ceph 19
```

Với `crush-failure-domain=host`, profile k=4, m=2 cần ít nhất sáu host. Trên Ceph 19, cả profile mới lẫn profile `default` (k=2, m=2) đều dùng `plugin=jerasure`; tài liệu hiện tại ghi mặc định là `plugin=isa`, nói thư viện Jerasure không còn được bảo trì, và khuyên dùng ISA-L cho pool mới.

## Đọc trạng thái health

```bash
ceph -s                 # trạng thái tổng: health, daemon, tóm tắt PG, I/O
ceph health detail      # mọi cảnh báo kèm mã và các đối tượng liên quan
ceph osd tree           # cây CRUSH: root > host > osd, kèm up/down và weight
ceph pg stat            # trạng thái PG trong một dòng
ceph pg dump_stuck      # các PG kẹt ở trạng thái không clean
ceph crash ls           # các lần daemon crash gần đây (ceph crash info <id> để xem chi tiết)
```

Health là `HEALTH_OK`, `HEALTH_WARN` hoặc `HEALTH_ERR`, và cảnh báo nào cũng có mã để tra trong trang "Health checks" của tài liệu. Cụm demo khởi động với:

```text
HEALTH_WARN Degraded data redundancy: 217/434 objects degraded (50.000%), 10 pgs degraded; OSD count 1 < osd_pool_default_size 2
[WRN] PG_DEGRADED: Degraded data redundancy: 217/434 objects degraded (50.000%), 10 pgs degraded
    pg 2.0 is active+undersized+degraded, acting [0]
[WRN] TOO_FEW_OSDS: OSD count 1 < osd_pool_default_size 2
```

Trạng thái PG, từ tốt tới đáng lo:

| Trạng thái | Ý nghĩa |
|---|---|
| `active+clean` | Đủ bản copy và nhất quán. Mục tiêu cần đạt |
| `undersized` | Số bản copy ít hơn `size` (một OSD đang down hoặc không đủ failure domain) |
| `degraded` | Một số object có ít bản copy hơn mức cần; recovery sẽ sửa |
| `peering` | Các OSD của PG đang thống nhất trạng thái; bình thường trong vài giây sau một thay đổi |
| `recovering`, `backfilling`, `remapped` | Dữ liệu đang được chép để khôi phục dự phòng hoặc cân bằng lại; sẽ có thêm tải |
| `peered` mà không có `active` | Số bản copy có mặt ít hơn `min_size`: **I/O vào PG này bị chặn** |
| `inconsistent` | Scrub phát hiện các bản copy khác nhau. Tìm nguyên nhân (thường là ổ hỏng; xem `dmesg` và SMART) trước khi chạy `ceph pg repair` |
| `stale` | Các OSD phụ trách không báo cáo; không biết trạng thái PG |
| `down`, `incomplete` | Ceph không tìm đủ lịch sử hay bản copy để đưa PG lên. Dừng lại và điều tra cẩn thận; đây là chỗ mất dữ liệu xảy ra |

## Dung lượng

```bash
ceph df          # dung lượng thô, và theo từng pool: STORED, USED, MAX AVAIL
ceph osd df      # mức dùng theo từng OSD; tìm OSD lệch (VAR khác xa 1.00)
ceph balancer status
```

- **Các ngưỡng** (mặc định, xem bằng `ceph osd dump`): **nearfull 0.85** (cảnh báo), **backfillfull 0.9** (không chuyển thêm dữ liệu vào OSD đó), **full 0.95** (dừng ghi vào các pool bị ảnh hưởng). Chỉ một OSD đầy là đủ dừng ghi, vì vậy mức dùng không đều rất quan trọng.
- **`MAX AVAIL` của từng pool** đã tính tới replication hay erasure coding, và tới OSD đầy nhất mà pool dùng. Đây là con số cần theo dõi, không phải dung lượng trống thô.
- **Chừa chỗ để khôi phục.** Với ba host, mất một host nghĩa là dữ liệu của nó phải được tạo lại trên hai host còn lại. Nếu không đủ chỗ, recovery kẹt ở `backfill_toofull`. Với cụm nhỏ, nên giữ dưới khoảng 70% dung lượng thô.
- Module **balancer** (bật sẵn, chế độ `upmap`) dàn đều PG trên các OSD; nó chờ khi còn object bị degraded (`"Some objects (0.500000) are degraded; try again later"`). Chênh lệch lớn trong `ceph osd df` thường do sai CRUSH weight hoặc ổ đĩa kích thước quá khác nhau.

## Bảo trì mà không gây cơn bão rebalance

Khi một OSD down đủ 10 phút (`mon_osd_down_out_interval`, 600 giây), Ceph đánh dấu nó **out** và bắt đầu chép dữ liệu của nó sang chỗ khác. Với một lần reboot có kế hoạch, đó là công sức và tải vô ích.

1. `ceph osd set noout`: OSD down sẽ không bị đánh dấu out (`ceph health detail` hiện `OSDMAP_FLAGS: noout flag(s) set` để nhắc).
2. Reboot hoặc bảo trì một host, chờ các OSD của nó `up` trở lại.
3. `ceph -s`: chờ mọi PG về `active+clean` rồi mới đụng tới host tiếp theo.
4. `ceph osd unset noout` khi xong host cuối cùng.

- Với cephadm, `ceph orch host maintenance enter <host>` và `ceph orch host maintenance exit <host>` làm việc tương tự cho một host và dừng các daemon của nó gọn gàng.
- **Mỗi lần một failure domain.** Đừng bao giờ tắt host thứ hai khi PG còn đang khôi phục từ host thứ nhất.
- **Thay ổ hỏng** (cephadm): `ceph orch osd rm <id> --replace` rút dữ liệu khỏi OSD và giữ lại ID của nó cho ổ mới. Lệnh này không hỏi xác nhận.
- **Nâng cấp** với cephadm: `ceph orch upgrade start --ceph-version <version>` nâng cấp daemon theo thứ tự an toàn; health hiện `HEALTH_WARN` trong lúc nâng cấp. Đọc release notes trước: có bản đổi giá trị mặc định hoặc loại bỏ tính năng.

## Sử dụng storage

```bash
# Block (RBD)
rbd create app-data/vol1 --size 1G
rbd info app-data/vol1                     # features: layering, exclusive-lock, object-map, fast-diff, deep-flatten
rbd snap create app-data/vol1@before-upgrade
rbd snap ls app-data/vol1
```

- Volume **RBD** được VM (OpenStack, Proxmox, libvirt) và Kubernetes dùng qua driver **Ceph CSI**, thường triển khai bằng **Rook**. Mỗi lúc chỉ nên có một client map volume ở chế độ đọc-ghi.
- **CephFS** cho một filesystem POSIX dùng chung; `ceph fs status` hiện trạng thái MDS, client và các pool phía sau.
- **RGW** cung cấp S3: tạo user bằng `radosgw-admin user create`, rồi dùng bất kỳ client S3 nào. Bucket policy, versioning và lifecycle rule chạy như S3 với các trường hợp thông dụng.

## Khi có gì đó sai

| Triệu chứng | Nguyên nhân thường gặp | Cần làm gì |
|---|---|---|
| Client treo khi ghi, PG hiện `peered` mà không có `active` | Số bản copy đang up ít hơn `min_size` | Đưa OSD hoặc host trở lại; đừng hạ `min_size` |
| Cảnh báo `SLOW_OPS`, độ trễ cao | Ổ quá tải hoặc sắp hỏng, hoặc mạng giữa các OSD có vấn đề | `ceph osd perf` để tìm OSD chậm, rồi SMART và `dmesg` trên host đó; kiểm mất gói và MTU trên cluster network |
| OSD flapping (lên xuống liên tục) | Lỗi mạng hoặc heartbeat bị timeout khi tải cao | Kiểm cluster network trước; Ceph ghi log `wrongly marked me down` |
| `OSD_NEARFULL`, rồi dừng ghi | Một OSD đầy hơn hẳn các OSD khác | `ceph osd df`, để balancer làm việc, thêm dung lượng; nâng ngưỡng chỉ câu thêm vài giờ |
| Recovery kẹt ở `backfill_toofull` | Không đủ chỗ trống để tạo lại bản copy | Thêm dung lượng hoặc xoá dữ liệu; giữ dưới 70% dung lượng thô |
| `PG_DAMAGED` / `inconsistent` | Scrub phát hiện các bản copy khác nhau | Tìm ổ hỏng trước, rồi mới `ceph pg repair` |
| `MON_DOWN`, lệnh `ceph` bị timeout | Mất quorum hoặc một MON không liên lạc được | Sửa host MON hoặc mạng; còn 2 trên 3 MON thì cụm vẫn chạy |

## Nguyên tắc thiết kế ngăn được phần lớn vấn đề

- **Số failure domain ít nhất bằng số bản copy**: ba host cho `size 3`, sáu host cho k=4, m=2 với failure domain là host, cộng thêm dung lượng dự phòng để khôi phục khi mất một host.
- **Số MON lẻ** (3 hoặc 5) trên các host và nguồn điện khác nhau.
- **Mạng**: nhanh (từ 25 GbE cho production), có dự phòng, và tốt nhất có cluster network riêng cho traffic replication và recovery. Lỗi mạng lộ ra dưới dạng slow ops và OSD flapping ([MTU](/vi/knowledge/networking-fundamentals/#mtu-request-nhỏ-thì-chạy-request-lớn-thì-treo)).
- **Ổ đĩa**: đưa ổ trực tiếp cho Ceph (HBA hoặc JBOD, không qua RAID controller); với HDD, đặt DB/WAL của BlueStore trên SSD hoặc NVMe. Tránh trộn ổ có kích thước quá khác nhau trong cùng một cây CRUSH.
- **Bộ nhớ**: mỗi OSD mặc định nhắm 4 GiB (`osd_memory_target` = 4294967296); tính RAM của host theo số OSD cộng phần dư.
- **Giám sát**: bật module Prometheus của MGR (`ceph mgr module enable prometheus`; metric ở cổng 9283 theo tài liệu, không thử được trong container demo) và đặt cảnh báo cho trạng thái health, OSD nearfull, OSD down, slow ops và PG không active ([Prometheus](/vi/knowledge/prometheus-grafana-loki/)).

## Đi xa hơn

- **Rook** để chạy Ceph trên Kubernetes, và Ceph CSI để pod dùng nó.
- **Multi-site**: replication RGW multisite và RBD mirroring để khôi phục sau thảm hoạ giữa các cụm ([backup và DR](/vi/knowledge/backup-disaster-recovery/)).
- **Tinh chỉnh hiệu năng**: CRUSH device class (tách pool SSD và HDD), thiết lập BlueStore, và benchmark bằng `rados bench` và engine RBD của fio.
- **Crimson**, OSD thế hệ mới, và gateway NVMe-oF để xuất RBD dưới dạng NVMe qua mạng.
- Các trang "Troubleshooting PGs" và "Health checks" trong tài liệu Ceph, giải thích từng mã health.
