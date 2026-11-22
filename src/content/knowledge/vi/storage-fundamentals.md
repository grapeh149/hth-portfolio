---
title: "Storage căn bản: IOPS và độ trễ, RAID, LVM, filesystem, block vs file vs object, NFS, và đo ổ đĩa cho trung thực"
summary: Bộ từ vựng giải thích hiệu năng lưu trữ (IOPS, throughput, độ trễ, queue depth) kèm số đo fio thật, các mức RAID và đánh đổi của chúng, LVM và cái bẫy của snapshot, ext4 so với XFS cùng các giá trị mặc định nên biết, so sánh block, file và object storage, tuỳ chọn mount NFS bảo vệ dữ liệu, và cách benchmark mà không tự lừa mình.
---

Các số đo fio bên dưới lấy trên một ổ SSD NVMe với fio 3.41; giá trị mặc định của ext4 và XFS lấy từ `mkfs` và `dumpe2fs`/`xfs_db` trên các file ảnh đĩa (e2fsprogs 1.47). Lệnh RAID và LVM theo man page của chúng và cần quyền root trên thiết bị block thật. Mở rộng ổ đĩa và fstab nằm trong [Linux cho công việc vận hành](/vi/knowledge/linux-server-essentials/#ổ-đĩa-và-filesystem).

## Từ vựng về hiệu năng

- **IOPS**: số thao tác I/O mỗi giây. Quan trọng với database và mọi thứ đọc ghi ngẫu nhiên nhiều mẩu nhỏ.
- **Throughput**: số byte mỗi giây. Quan trọng với backup, streaming, file lớn. Throughput = IOPS × kích thước block.
- **Độ trễ (latency)**: một thao tác mất bao lâu. Là thứ người dùng cảm nhận; trên ổ nhanh tính bằng micro giây.
- **Queue depth**: có bao nhiêu thao tác đang chạy cùng lúc. Ổ đĩa chỉ đạt được IOPS danh định khi có đủ request xếp hàng; một luồng đợi xong lần đọc này mới gửi lần đọc tiếp chỉ nhận được một phần nhỏ.

Đo trên một ổ SSD NVMe:

| Phép đo (fio, `--direct=1`) | Kết quả |
|---|---|
| Đọc ngẫu nhiên 4 KiB, queue depth 1 | 10,3k IOPS, độ trễ trung vị 85 µs, phân vị 99 là 112 µs |
| Đọc ngẫu nhiên 4 KiB, queue depth 32 | 113k IOPS (gấp 11 lần, cùng một ổ) |
| Đọc tuần tự 1 MiB, queue depth 8 | 3,2 GiB/s |

Dòng đầu cho thấy quan hệ giữa ba con số (định luật Little): mỗi lần một request, IOPS ≈ 1 / độ trễ, và 1 / 85 µs ≈ 11,7k. Dòng thứ hai cho thấy vì sao queue depth quan trọng: cùng một ổ làm được gấp mười một lần khi có đủ việc để làm song song. Database với một connection bận rộn giống dòng đầu; với năm mươi connection thì giống dòng thứ hai.

Volume trên cloud tuân theo cùng quy luật với giới hạn riêng: một volume EBS gp3 bắt đầu ở 3.000 IOPS và 125 MiB/s bất kể kích thước, và lưu trữ qua mạng thêm độ trễ so với NVMe cục bộ ([chi tiết AWS](/vi/knowledge/aws-core-services/#ec2-và-ebs)).

## Benchmark mà không tự lừa mình

```bash
# Đọc ngẫu nhiên 4 KiB ở queue depth 32, bỏ qua page cache, trên một file thử 1 GiB
fio --name=randread --filename=/data/fio.test --size=1G --runtime=30 --time_based \
    --ioengine=libaio --direct=1 --rw=randread --bs=4k --iodepth=32

# Throughput tuần tự
fio --name=seqread --filename=/data/fio.test --size=1G --runtime=30 --time_based \
    --ioengine=libaio --direct=1 --rw=read --bs=1M --iodepth=8
```

Ba cách các phép đo cho bài này đã sai trước khi đúng:

- **Đo bộ nhớ thay vì ổ đĩa.** Lần chạy đầu dùng một thư mục dưới `/tmp`, mà trên Fedora (và nhiều hệ thống khác) đó là **tmpfs**, nằm trong RAM. Kết quả là 351k IOPS ở queue depth 1 và 7 GiB/s. Kiểm bằng `findmnt -T /đường/dẫn` xem mình thực sự đang đo cái gì.
- **Quên `--direct=1`.** Thiếu nó, lần đọc có thể lấy từ page cache và bạn lại đo RAM. Với `--ioengine=libaio` còn thêm một hiệu ứng: I/O có buffer chạy đồng bộ, nên `--iodepth=32` bị bỏ qua mà không báo gì. Lần chạy không có `--direct=1` cho 10,2k IOPS, bằng đúng queue depth 1.
- **`dd` không phải là benchmark**: một luồng, một queue depth, và page cache cản đường trừ khi thêm `oflag=direct`.

Đo với đúng kích thước block và queue depth của workload thật, trên file lớn hơn RAM nếu cache có ảnh hưởng, và chỉ chạy phép đo ghi trên ổ mà bạn chấp nhận mất dữ liệu.

## Thiết bị block và phân vùng

```bash
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS,MODEL   # cây ổ đĩa, phân vùng, LVM, RAID
ls -l /dev/disk/by-id/                            # tên cố định, không đổi sau reboot hay khi đổi thứ tự
sudo smartctl -a /dev/nvme0n1                     # sức khoẻ: mức hao mòn, lỗi media, nhiệt độ
```

Dùng bảng phân vùng GPT, gọi ổ đĩa theo ID hoặc UUID của filesystem thay vì `/dev/sdb`, và theo dõi dữ liệu SMART (sector bị thay thế trên HDD, phần trăm đã dùng và lỗi media trên SSD) để thay ổ trước khi nó hỏng.

## RAID

| Mức | Bố trí | Dung lượng dùng được (n ổ) | Chịu được | Chi phí ghi | Dùng cho |
|---|---|---|---|---|---|
| 0 | Striping | n | Không gì cả: mất một ổ = mất hết | Thấp nhất | Chỉ dữ liệu nháp |
| 1 | Mirroring | 1 ổ | n − 1 ổ hỏng | Mỗi lần ghi vào mọi ổ | Ổ khởi động, volume nhỏ quan trọng |
| 5 | Striping + một parity | n − 1 | 1 ổ | Cao (đọc-sửa-ghi) | Tránh dùng với HDD dung lượng lớn |
| 6 | Striping + hai parity | n − 2 | 2 ổ | Cao hơn | Dàn HDD lớn |
| 10 | Các cặp mirror, rồi striping | n / 2 | Mỗi cặp một ổ | Thấp | Database: nhanh và bền |

- **RAID không phải là backup.** Nó chịu được hỏng ổ, không chịu được bảng bị xoá, ransomware hay controller ghi hỏng dữ liệu ([backup](/vi/knowledge/backup-disaster-recovery/)).
- **Lúc rebuild mới là lúc nguy hiểm.** Mọi ổ còn lại bị đọc từ đầu tới cuối; với HDD lớn việc này mất nhiều giờ trong lúc vẫn chịu tải, và thêm một ổ hỏng hay một sector không đọc được trong lúc đó có thể làm mất cả dàn. Vì thế RAID 5 trên HDD lớn không được khuyến khích, nên dùng RAID 6 hoặc 10.
- RAID phần mềm trên Linux (`mdadm`): `cat /proc/mdstat` cho xem trạng thái và tiến độ rebuild, `sudo mdadm --detail /dev/md0` cho xem các thành viên. Đặt cảnh báo khi dàn RAID bị degraded.
- Trên cloud, volume như EBS đã được nhân bản trong availability zone của nó; RAID 0 giữa các volume đôi khi được dùng để tăng throughput, không bao giờ để an toàn.

## LVM

LVM đặt một lớp linh hoạt giữa ổ đĩa và filesystem: **physical volume** (ổ hoặc phân vùng) hợp thành **volume group**, từ đó cắt ra các **logical volume**.

```bash
sudo pvs; sudo vgs; sudo lvs                       # những gì đang có, và dung lượng trống trong mỗi VG
sudo lvextend -r -L +20G /dev/vg0/data             # mở rộng LV và filesystem của nó trong một bước
sudo lvcreate -s -L 5G -n data-snap /dev/vg0/data  # snapshot, ví dụ trước khi nâng cấp
```

- **Snapshot dùng cơ chế copy-on-write**: lần ghi đầu tiên vào mỗi block sau khi snapshot tốn thêm một lần chép, nên hiệu năng ghi giảm trong lúc snapshot còn tồn tại. Snapshot kiểu cổ điển dùng hết vùng dành riêng sẽ trở thành **không hợp lệ** và mất. Chỉ dùng trong thời gian ngắn (quanh một thay đổi rủi ro) rồi xoá đi.
- **Thin provisioning** cho phép các volume hứa nhiều dung lượng hơn pool thực có. Khi pool đầy thật, mọi thin volume trong pool đều ghi lỗi. Theo dõi mức dùng của pool (`lvs` hiện `Data%`) nếu có dùng.
- Chừa sẵn dung lượng trống trong volume group; đó là thứ biến việc mở rộng volume lúc 3 giờ sáng thành một lệnh.

## Filesystem

| | ext4 | XFS |
|---|---|---|
| Mở rộng | Online hoặc offline | Chỉ online (`xfs_growfs` trên điểm mount) |
| Thu nhỏ | Offline (`resize2fs`) | Không |
| Inode | Cố định từ lúc `mkfs` (mặc định mỗi 16 KiB một inode; mỗi 32 hoặc 64 KiB với volume từ 4 TiB hoặc 16 TiB) | Cấp theo nhu cầu (mặc định tối đa 25% dung lượng) |
| Dung lượng dành riêng | Mặc định 5% cho root | Không có |
| Điểm mạnh | Đơn giản, bền, thu nhỏ được | File và volume lớn, I/O song song; mặc định của RHEL |

Quan sát với giá trị mặc định của `mkfs` trên một volume 10 GiB:

- ext4 dành sẵn **131.072 block (512 MiB, 5%)** cho root, nên user thường thấy "đầy ổ" trong khi `df` vẫn còn trống. Trên volume dữ liệu lớn đó là một khoảng lãng phí đáng kể; `tune2fs -m 1 /dev/…` giảm xuống còn 1%.
- ext4 tạo **655.360 inode** và không bao giờ có thêm được. Volume chứa hàng triệu file nhỏ cần nhiều inode hơn ngay lúc tạo (`mkfs.ext4 -i 4096` cho 2.621.440), hoặc dùng XFS, vốn cấp inode động. "No space left on device" trong khi `df -h` vẫn còn chỗ gần như luôn là chuyện này (`df -i`).
- Một file ảnh ext4 được mở rộng từ 10 lên 12 GiB và thu nhỏ còn 6 GiB khi offline bằng `resize2fs`; XFS chỉ có `xfs_growfs`, nên hãy chọn kích thước XFS để còn mở rộng, đừng bao giờ tính chuyện thu nhỏ.
- **btrfs và ZFS** thêm checksum cho mọi dữ liệu (bit rot được phát hiện và, nếu có dư thừa, được sửa khi scrub), snapshot rẻ và nén. ZFS phổ biến cho storage server; btrfs là mặc định trên Fedora và SUSE.
- Mount volume dữ liệu với `noatime` (hoặc mặc định `relatime`) để tránh một lần ghi sau mỗi lần đọc.

## Block, file và object storage

| | Block | File | Object |
|---|---|---|---|
| Nhận được gì | Một ổ đĩa thô; bạn tự tạo filesystem lên đó | Một filesystem dùng chung qua mạng | Object (key, dữ liệu, metadata) qua HTTP |
| Ví dụ | EBS, iSCSI, Ceph RBD, ổ cục bộ | NFS, SMB, EFS, CephFS | S3, Ceph RGW, MinIO, R2 |
| Dùng chung bởi | Thường mỗi lúc một server | Nhiều client | Bao nhiêu client cũng được |
| Ngữ nghĩa | Mọi thứ ổ cục bộ làm được | POSIX: rename, append, lock | Ghi/đọc cả object; không sửa một phần, không rename |
| Hợp với | Database, ổ VM, mọi thứ nhạy với độ trễ | File dùng chung, thư mục home, ứng dụng cũ | Backup, media, log, data lake, site tĩnh |

Chọn sai là nguồn chậm phổ biến: database trên NFS, hoặc ứng dụng coi S3 như filesystem với hàng nghìn object nhỏ và việc liệt kê thư mục.

## NFS

```bash
showmount -e nfs-server                     # server đang export những gì (NFSv3)
sudo mount -t nfs4 -o hard,nfsvers=4.1,rsize=1048576,wsize=1048576,noresvport \
  fs-0123.efs.ap-southeast-1.amazonaws.com:/ /mnt/shared
nfsstat -m                                  # tuỳ chọn mà một mount thực sự nhận được
```

- **`hard` (mặc định) thử lại mãi mãi** khi server không trả lời; tiến trình bị treo nhưng dữ liệu vẫn nhất quán. **`soft` trả lỗi I/O** sau một khoảng timeout, và man page của NFS cảnh báo nó có thể gây **hỏng dữ liệu một cách âm thầm**. AWS khuyên dùng `hard` cho EFS cũng vì lý do này.
- Dùng NFSv4.1 trở lên (một cổng, cơ chế lock tốt hơn); `nconnect=N` mở nhiều kết nối TCP cho mỗi mount để tăng throughput trên mạng nhanh.
- NFS chậm ở metadata: liệt kê hay tạo nhiều file nhỏ, mỗi lần tốn một vòng đi về qua mạng. Hãy build và để cache trên ổ cục bộ.
- `df` hay `ls` bị treo trên client thường nghĩa là một NFS server không tới được với mount kiểu hard: `findmnt -t nfs,nfs4` cho biết là cái nào.

## Đi xa hơn

- **Ceph**: block, file và object storage từ cùng một cụm phân tán ([Ceph cho người vận hành](/vi/knowledge/ceph-fundamentals/)).
- **ZFS** chuyên sâu: pool, vdev, cache ARC, `zfs send` để replicate.
- **Lưu trữ trên Kubernetes**: driver CSI, StorageClass, Longhorn và Rook-Ceph.
- **NVMe over Fabrics** (NVMe/TCP, NVMe/RDMA): ổ đĩa từ xa với độ trễ gần như cục bộ, nền tảng của các mạng lưu trữ hiện đại.
- **Erasure coding** như lựa chọn tiết kiệm dung lượng thay cho replication trong lưu trữ phân tán.
