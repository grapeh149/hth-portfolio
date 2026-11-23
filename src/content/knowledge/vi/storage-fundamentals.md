---
title: "Storage căn bản: IOPS và độ trễ, RAID, LVM, filesystem, block vs file vs object, NFS, và đo ổ đĩa cho trung thực"
summary: Bộ từ vựng giải thích hiệu năng lưu trữ (IOPS, throughput, độ trễ, queue depth) kèm số đo fio thật, đường đi của một thao tác I/O trong kernel, các mức RAID và đánh đổi của chúng, LVM và cái bẫy của snapshot, ext4 so với XFS cùng các giá trị mặc định nên biết, so sánh block, file và object storage, tuỳ chọn mount NFS bảo vệ dữ liệu, benchmark mà không tự lừa mình, và bảng xử lý "đĩa đầy mà không đầy".
---

Dành cho người vận hành database hay server và cần hiểu vì sao ổ đĩa chậm hoặc đầy; cần biết Linux cơ bản ([Linux cho công việc vận hành](/vi/knowledge/linux-server-essentials/#ổ-đĩa-và-filesystem), bài đó có cả cách mở rộng ổ đĩa và fstab). Kiểm lại ngày 2026-11-23: số đo fio lấy trên một ổ SSD NVMe với fio 3.39; giá trị mặc định của ext4/XFS và các output "đĩa đầy" lấy từ file ảnh đĩa và loop mount trong container Alpine 3.22 (e2fsprogs 1.47.2, xfsprogs 6.14). Lệnh RAID và LVM theo man page của chúng; chúng cần quyền root trên thiết bị block thật và không được chạy cho bài này.

## Từ vựng về hiệu năng

- **IOPS**: số thao tác I/O mỗi giây. Quan trọng với database và mọi thứ đọc ghi ngẫu nhiên nhiều mẩu nhỏ.
- **Throughput**: số byte mỗi giây. Quan trọng với backup, streaming, file lớn. Throughput = IOPS × kích thước block.
- **Độ trễ (latency)**: một thao tác mất bao lâu. Là thứ người dùng cảm nhận; trên ổ nhanh tính bằng micro giây.
- **Queue depth**: số thao tác đang chạy cùng lúc. Ổ đĩa chỉ đạt mức IOPS quảng cáo khi có đủ yêu cầu xếp hàng, giống siêu thị có mười quầy thu ngân mà mỗi lần chỉ cho một khách vào thì vẫn chậm.

Đo trên một ổ SSD NVMe:

| Phép thử (fio, `--direct=1`) | Kết quả |
|---|---|
| Đọc ngẫu nhiên 4 KiB, queue depth 1 | 10,4k IOPS, độ trễ trung vị 84 µs, phân vị 99 là 104 µs |
| Đọc ngẫu nhiên 4 KiB, queue depth 32 | 110k IOPS (gấp khoảng 11 lần, cùng một ổ) |
| Đọc tuần tự 1 MiB, queue depth 8 | 3,2 GiB/s |

- Khi mỗi lần chỉ có một yêu cầu, IOPS ≈ 1 / độ trễ (định luật Little): 1 / 84 µs ≈ 11,9k.
- Cùng một ổ làm được gấp mười một lần khi có đủ việc để làm song song. Database có một kết nối bận rộn hành xử như dòng đầu; có năm mươi kết nối thì như dòng thứ hai.

Volume trên cloud theo cùng quy luật với giới hạn riêng: volume EBS gp3 bắt đầu ở 3.000 IOPS và 125 MiB/s bất kể dung lượng, và lưu trữ gắn qua mạng có độ trễ cao hơn NVMe gắn trong máy ([chi tiết AWS](/vi/knowledge/aws-core-services/#ec2-và-ebs)).

## Đường đi của một lần đọc

```plaintext
 ứng dụng: read(fd, buf, 4096)
           │
           ▼
┌──────────────────────┐  trúng: lấy từ RAM, không chạm
│ page cache (RAM)     │  tới ổ đĩa; đây là thứ fio đo
└──────────┬───────────┘  khi thiếu --direct=1
           │ trượt, hoặc O_DIRECT (fio --direct=1)
           ▼
┌──────────────────────┐
│ filesystem           │  ext4, XFS, btrfs: file → block
└──────────┬───────────┘
           ▼
┌──────────────────────┐  queue depth = số yêu cầu chờ ở
│ hàng đợi block layer │  đây cùng lúc (iostat: aqu-sz)
└──────────┬───────────┘
           ▼
┌──────────────────────┐  NVMe, SSD SATA, HDD, hoặc volume
│ thiết bị             │  qua mạng (EBS, Ceph RBD)
└──────────────────────┘
```

**Page cache** là phần RAM Linux dùng để giữ dữ liệu file vừa đọc hay ghi. Nhờ nó mà đọc lại cùng một file rất nhanh, vì nó mà `free` hiện ít bộ nhớ "free" trên một server khoẻ mạnh, và cũng vì nó mà benchmark phải đi vòng qua nó.

## Benchmark mà không tự lừa mình

```bash
# Đọc ngẫu nhiên 4 KiB ở queue depth 32, bỏ qua page cache, trên file thử 1 GiB
fio --name=randread --filename=/data/fio.test --size=1G --runtime=30 --time_based \
    --ioengine=libaio --direct=1 --rw=randread --bs=4k --iodepth=32

# Throughput tuần tự
fio --name=seqread --filename=/data/fio.test --size=1G --runtime=30 --time_based \
    --ioengine=libaio --direct=1 --rw=read --bs=1M --iodepth=8

rm /data/fio.test
```

Ba cách benchmark nói dối, cách nào cũng đã được tái hiện cho bài này:

- **Đo bộ nhớ thay vì ổ đĩa.** Trên tmpfs, filesystem nằm trong RAM (`/tmp` trên Fedora và nhiều hệ thống khác), phép thử queue depth 1 báo **334k IOPS**, gấp ba mươi lần ổ thật. Kiểm thứ mình đang đo bằng `findmnt -T /đường/dẫn`.
- **Quên `--direct=1`.** Lần đọc có thể lấy từ page cache, và với `--ioengine=libaio` thì I/O qua cache là đồng bộ, nên `--iodepth=32` bị lặng lẽ bỏ qua: lần chạy thiếu `--direct=1` cho **10,2k IOPS**, đúng con số của queue depth 1.
- **`dd` không phải công cụ benchmark**: một luồng, một queue depth, và page cache chen giữa nếu không thêm `oflag=direct`.

Hãy thử với kích thước block và queue depth của tải thật, trên file lớn hơn RAM nếu cache có ảnh hưởng, và chỉ chạy phép thử ghi trên ổ mà mất dữ liệu cũng không sao.

## Thiết bị block và phân vùng

```bash
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS,MODEL   # cây ổ đĩa, phân vùng, LVM, RAID
ls -l /dev/disk/by-id/                            # tên ổn định, không đổi khi reboot hay đổi thứ tự
sudo smartctl -a /dev/nvme0n1                     # sức khoẻ: độ mòn, lỗi media, nhiệt độ
iostat -x 1                                       # theo từng thiết bị: r_await/w_await (ms), aqu-sz, %util
```

- Dùng bảng phân vùng GPT, và gọi ổ theo ID hoặc UUID của filesystem thay vì `/dev/sdb`, vì tên này có thể đổi giữa các lần khởi động.
- Theo dõi dữ liệu SMART (reallocated sector trên HDD; percentage used và media error trên SSD) để thay ổ trước khi nó hỏng.
- Trong `iostat`, `r_await`/`w_await` là độ trễ ứng dụng cảm nhận. `%util` gần 100% nghĩa là bão hoà với HDD, nhưng NVMe phục vụ nhiều yêu cầu song song, nên với nó con số này chỉ nghĩa là "có bận vào một lúc nào đó trong mỗi chu kỳ đo".

## RAID

| Mức | Cách xếp | Dung lượng dùng được (n ổ) | Chịu được | Chi phí ghi | Dùng cho |
|---|---|---|---|---|---|
| 0 | Striping | n | Không gì cả: mất một ổ = mất hết | Thấp nhất | Chỉ dữ liệu nháp |
| 1 | Mirroring | 1 ổ | Hỏng n − 1 ổ | Mỗi lần ghi vào mọi ổ | Ổ boot, volume nhỏ quan trọng |
| 5 | Striping + một parity | n − 1 | 1 ổ | Cao (đọc-sửa-ghi) | Tránh dùng với HDD dung lượng lớn |
| 6 | Striping + hai parity | n − 2 | 2 ổ | Cao hơn | Dàn HDD lớn |
| 10 | Các cặp mirror, rồi striping | n / 2 | Mỗi cặp một ổ | Thấp | Database: nhanh và bền |

- **RAID không phải backup.** Nó chịu được hỏng ổ, không chịu được một bảng bị xoá, ransomware hay controller ghi hỏng dữ liệu ([backup](/vi/knowledge/backup-disaster-recovery/)).
- **Rebuild là lúc nguy hiểm.** Mọi ổ còn lại bị đọc từ đầu tới cuối; với HDD lớn việc này mất nhiều giờ khi đang có tải, và thêm một ổ hỏng hoặc một sector không đọc được trong lúc đó có thể mất cả dàn. Vì vậy với HDD lớn người ta chọn RAID 6 hoặc 10 thay vì RAID 5.
- RAID mềm trên Linux (`mdadm`): `cat /proc/mdstat` cho biết trạng thái và tiến độ rebuild, `sudo mdadm --detail /dev/md0` cho biết các thành viên. Đặt cảnh báo khi dàn bị degraded.
- Trên cloud, volume như EBS đã được replicate bên trong availability zone; đôi khi người ta RAID 0 nhiều volume để tăng throughput, không bao giờ để an toàn hơn.

## LVM

LVM (Logical Volume Manager) đặt một lớp linh hoạt giữa ổ đĩa và filesystem:

```plaintext
 /dev/nvme1n1    /dev/nvme2n1      physical volume (PV)
       └───────┬───────┘
               ▼
┌─────────────────────────────┐
│ vg0: kho extent, 2 TiB      │    volume group (VG)
└───┬──────────┬──────────┬───┘
    ▼          ▼          ▼
 lv data    lv logs    chỗ trống   logical volume (LV),
 ext4 /srv  xfs /var   (mở rộng,   mỗi cái có
                       snapshot)   filesystem riêng
```

```bash
sudo pvs; sudo vgs; sudo lvs                       # có gì, và chỗ trống trong từng VG
sudo lvextend -r -L +20G /dev/vg0/data             # mở rộng LV và filesystem của nó trong một bước
sudo lvcreate -s -L 5G -n data-snap /dev/vg0/data  # snapshot, ví dụ trước khi nâng cấp
sudo lvremove /dev/vg0/data-snap                   # xoá khi thay đổi đã ổn
```

- **Snapshot là copy-on-write**: lần ghi đầu tiên vào mỗi block sau khi tạo snapshot tốn thêm một lần copy, nên hiệu năng ghi giảm trong lúc snapshot còn tồn tại. Snapshot kiểu cổ điển dùng hết vùng dành riêng sẽ thành **invalid** và mất. Chỉ dùng trong thời gian ngắn, quanh một thay đổi rủi ro.
- **Thin provisioning** cho phép các volume hứa nhiều chỗ hơn pool thực có. Khi pool thật sự đầy, mọi thao tác ghi vào các thin volume trong đó bị treo rồi lỗi. Nếu dùng thì theo dõi mức dùng pool (`lvs` hiện `Data%`).
- Luôn chừa ít chỗ trống trong volume group; nhờ nó mà mở rộng volume lúc 3 giờ sáng chỉ là một lệnh.

## Filesystem

| | ext4 | XFS |
|---|---|---|
| Mở rộng | Online hoặc offline | Chỉ online (`xfs_growfs` trên mount point) |
| Thu nhỏ | Offline (`resize2fs`) | Không |
| Inode | Cố định lúc `mkfs`: mặc định một inode cho mỗi 16 KiB, mỗi 32 KiB từ 4 TiB và mỗi 64 KiB từ 16 TiB | Cấp khi cần, tối đa 25% dung lượng (`imaxpct=25`) |
| Chỗ dành riêng | Mặc định 5% cho root | Không có |
| Điểm mạnh | Đơn giản, bền, thu nhỏ được | File và volume lớn, I/O song song; mặc định của RHEL |

**Inode** là bản ghi filesystem giữ cho mỗi file hay thư mục (chủ sở hữu, quyền, dữ liệu nằm ở đâu); file nào cũng cần một inode, dù nhỏ đến đâu. Quan sát với `mkfs` mặc định trên volume 10 GiB:

- ext4 dành **131.072 block (512 MiB, 5%)** cho root, nên user thường thấy "đĩa đầy" trong khi `df` vẫn còn chỗ. Trên volume dữ liệu lớn, đó là rất nhiều chỗ bị phí; `tune2fs -m 1` giảm xuống 26.214 block (1%).
- ext4 tạo **655.360 inode** và không bao giờ có thêm được. Volume chứa hàng triệu file nhỏ cần nhiều hơn ngay lúc tạo (`mkfs.ext4 -i 4096` cho 2.621.440), hoặc dùng XFS.
- Một file ảnh ext4 được mở rộng từ 10 lên 12 GiB và thu xuống 6 GiB khi offline bằng `resize2fs`. XFS chỉ mở rộng được, nên hãy tính dung lượng volume XFS cho tăng trưởng.
- **btrfs và ZFS** thêm checksum cho mọi dữ liệu (bit rot bị phát hiện và, nếu có dự phòng, được scrub sửa), snapshot rẻ và nén. ZFS phổ biến trên server lưu trữ; btrfs là mặc định trên Fedora và openSUSE.
- `relatime` mặc định đã tránh được phần lớn các lần ghi thời gian truy cập; `noatime` bỏ nốt phần còn lại.

## Khi đĩa "đầy" mà không đầy

Mỗi dòng đã được tái hiện trên một loop mount ext4 64 MiB:

| Triệu chứng | Nguyên nhân | Kiểm và xử lý |
|---|---|---|
| `No space left on device` trong khi `df -h` còn 53.7M | Hết inode: `df -i` hiện `2048 2048 0 100%` | Xoá file nhỏ (cache, session, hàng đợi mail) hoặc tạo lại filesystem với nhiều inode hơn |
| `df` báo dùng 75%, `du` báo 57K | File đã xoá vẫn đang mở: một file log 40 MiB bị xoá trong khi một tiến trình còn giữ nó | `lsof +L1` liệt kê nó là `big.log (deleted)`; restart tiến trình hoặc gửi signal để nó mở lại log. Khi tiến trình thoát, `df` về lại 0% |
| User thường không ghi được, root ghi được, `df` còn vài % | Block dành riêng của ext4 | Đúng thiết kế; dùng `tune2fs -m 1` cho volume dữ liệu |
| `df` hoặc `ls` bị treo | NFS server không liên lạc được, mount kiểu hard | `findmnt -t nfs,nfs4` để tìm (phần tiếp theo) |
| Filesystem bỗng thành read-only | Kernel gặp lỗi I/O hoặc lỗi metadata và mount lại (`errors=remount-ro`) | Xem `dmesg` để tìm lỗi thiết bị, kiểm SMART, chạy `fsck` khi đã unmount |

## Block, file và object storage

| | Block | File | Object |
|---|---|---|---|
| Bạn nhận được gì | Một ổ đĩa thô; bạn tự đặt filesystem lên | Một filesystem dùng chung qua mạng | Các object (key, dữ liệu, metadata) qua HTTP |
| Ví dụ | EBS, iSCSI, Ceph RBD, ổ local | NFS, SMB, EFS, CephFS | S3, Ceph RGW, MinIO, R2 |
| Dùng chung bởi | Mỗi lúc một server (thường là vậy) | Nhiều client | Bao nhiêu client cũng được |
| Ngữ nghĩa | Mọi thứ ổ local làm được | POSIX: rename, append, lock | Put/get cả object; không sửa một phần, không rename |
| Hợp với | Database, ổ VM, mọi thứ nhạy với độ trễ | File dùng chung, thư mục home, ứng dụng cũ | Backup, media, log, data lake, site tĩnh |

Chọn sai là nguồn chậm hay gặp: database đặt trên NFS, hoặc ứng dụng coi S3 như filesystem với hàng nghìn object tí hon và liệt kê thư mục liên tục.

## NFS

```bash
showmount -e nfs-server                     # server đang export những gì (NFSv3)
sudo mount -t nfs4 -o nfsvers=4.1,rsize=1048576,wsize=1048576,hard,timeo=600,retrans=2,noresvport \
  fs-0123.efs.ap-southeast-1.amazonaws.com:/ /mnt/shared
nfsstat -m                                  # các tuỳ chọn mà mount thật sự nhận được
```

- **`hard` (mặc định) thử lại mãi mãi** khi server không trả lời; tiến trình bị treo nhưng dữ liệu nhất quán. **`soft` trả lỗi I/O** sau một khoảng timeout, và man page `nfs(5)` cảnh báo nó có thể gây **hỏng dữ liệu âm thầm**. Các tuỳ chọn ở trên là bộ AWS khuyến nghị cho EFS.
- Dùng NFSv4.1 trở lên (một cổng, lock tốt hơn); `nconnect=N` mở nhiều kết nối TCP cho mỗi mount để tăng throughput trên mạng nhanh.
- NFS chậm với metadata: liệt kê hay tạo nhiều file nhỏ tốn một vòng mạng cho mỗi file. Build thư mục và cache trên ổ local.

## Đi xa hơn

- **Ceph**: block, file và object storage từ một cluster phân tán ([Ceph cho người vận hành](/vi/knowledge/ceph-fundamentals/)).
- **ZFS** chuyên sâu: pool, vdev, cache ARC, `zfs send` để replicate.
- **Storage trong Kubernetes**: CSI driver, StorageClass, Longhorn và Rook-Ceph.
- **NVMe over Fabrics** (NVMe/TCP, NVMe/RDMA): ổ đĩa ở xa với độ trễ gần như ổ local.
- **Erasure coding**, lựa chọn tiết kiệm dung lượng thay cho replication trong lưu trữ phân tán.
