---
title: "Backup và khôi phục sau thảm hoạ: RPO và RTO, backup kẻ tấn công không xoá được, restic, cloud và Kubernetes, và restore đã thật sự thử"
summary: Cách quyết định backup cái gì và phải khôi phục nhanh tới đâu, quy tắc 3-2-1 và tính bất biến, snapshot khác backup thế nào, backup file bằng restic (kèm output và exit code thật), AWS Backup, S3 Object Lock, Kubernetes, theo dõi để biết backup thật sự chạy, diễn tập restore, bảng xử lý sự cố, và bốn chiến lược khôi phục sau thảm hoạ cùng đánh đổi của chúng.
---

Dành cho người phụ trách server, database hay tài khoản cloud và phải trả lời câu "lấy lại được không, mất bao lâu?"; cần biết Linux cơ bản ([Linux cho công việc vận hành](/vi/knowledge/linux-server-essentials/)). Lệnh và output restic lấy từ restic 0.20.0 chạy trong Docker ngày 2026-11-23, kể cả mọi exit code trong bảng. Dữ kiện AWS được đối chiếu với tài liệu AWS và whitepaper "Disaster Recovery of Workloads on AWS" tháng 11/2026; không có gì được chạy trên tài khoản AWS thật. Backup database (dump, WAL archiving, point-in-time recovery) nằm ở [PostgreSQL cho vận hành](/vi/knowledge/postgresql-operations/#backup-restore-được).

## Bắt đầu từ hai con số: RPO và RTO

- **RPO (recovery point objective)**: lượng dữ liệu chấp nhận mất, tính bằng thời gian. Backup mỗi đêm nghĩa là RPO tới 24 giờ.
- **RTO (recovery time objective)**: dịch vụ được phép ngừng bao lâu trong lúc restore.

```plaintext
   backup gần nhất   sự cố xảy ra   dịch vụ chạy lại
 ───────┬───────────────┬───────────────┬──────▶ thời gian
        │◀──── RPO ────▶│◀──── RTO ────▶│
        │ dữ liệu ghi   │ thời gian chết│
        │ ở đây bị mất  │ restore, kiểm │
```

Thống nhất hai con số này cho từng hệ thống với người phụ trách phía nghiệp vụ, vì chúng quyết định mọi thứ còn lại:

| Hệ thống | RPO thường gặp | RTO thường gặp | Kéo theo điều gì |
|---|---|---|---|
| Database khách hàng | Vài phút | Dưới một giờ | WAL archiving liên tục hoặc point-in-time recovery, có standby hoặc đường restore nhanh |
| File người dùng tải lên (S3) | Vài phút | Vài giờ | Versioning, replicate sang region hoặc tài khoản khác |
| Wiki nội bộ | 24 giờ | Một ngày | Backup mỗi đêm là đủ |
| App server không trạng thái | Không áp dụng | Vài phút | Không có gì để backup: dựng lại từ code, image và IaC |

## Backup cái gì, dựng lại cái gì

- **Backup thứ không tạo lại được**: database, file người dùng tải lên, volume có trạng thái, Terraform state, secret (từ secret manager), bản export DNS zone.
- **Dựng lại thứ dựng lại được**: server từ Terraform và Ansible, container từ image, cấu hình từ git. Dựng lại là một phần của kế hoạch khôi phục, nên cũng phải thử.
- **Liệt kê những gì việc restore phụ thuộc vào**: container registry, hệ thống CI, DNS, identity provider, nơi lưu secret, và thông tin đăng nhập để tới được chỗ backup. Backup mà khoá của nó nằm trên chính server vừa chết thì không tính.

## Quy tắc 3-2-1, và vì sao tính bất biến giờ quan trọng

- **3** bản dữ liệu, trên **2** loại lưu trữ khác nhau, có **1** bản ở nơi khác (region khác, nhà cung cấp khác).
- Phiên bản hiện đại thêm **1** bản **bất biến hoặc offline** và **0** lỗi khi thử restore. Ransomware, và kẻ tấn công cầm được quyền admin, nhắm vào backup trước tiên. Nếu ai xoá được production cũng xoá được backup, bạn chỉ có một bản, không phải ba.

```plaintext
┌──────────────────────────────┐
│ bản 1: dữ liệu production    │  server, RDS, S3, volume
└──────────────┬───────────────┘
               │ job backup (restic, AWS Backup, Velero)
               ▼
┌──────────────────────────────┐
│ bản 2: nơi lưu backup        │  loại lưu trữ khác, cùng
│ repo restic, backup vault    │  region: restore hằng ngày
└──────────────┬───────────────┘
               │ rule copy hoặc replication
               ▼
┌──────────────────────────────┐
│ bản 3: tài khoản+region khác │  ở nơi khác và bất biến:
│ Object Lock hoặc Vault Lock  │  quyền production không
└──────────────────────────────┘  xoá được
```

Trên AWS, bản 3 thường nằm ở **một tài khoản AWS riêng** mà quyền production không chạm tới được, được bảo vệ bằng một trong hai cách:

- **S3 Object Lock** ở chế độ compliance: không user nào xoá hay ghi đè được một phiên bản object đang được bảo vệ trước ngày hết hạn giữ, kể cả root user.
- **AWS Backup Vault Lock** ở chế độ compliance: sau thời gian ân hạn ít nhất 72 giờ, không ai gỡ được lock, rút ngắn thời gian giữ hay xoá recovery point sớm. Trong thời gian ân hạn vẫn gỡ lock được, đó là lúc để thử nó.

## Snapshot, replica và backup là những thứ khác nhau

- **Snapshot** trong cùng hệ thống (EBS snapshot, ZFS snapshot, backup tự động của RDS) nhanh và tiện, nhưng mất theo tài khoản, region hay hệ thống lưu trữ chứa nó. Phải copy nó ra chỗ khác thì mới tính là backup.
- **Replica** (replication database, S3 replication, RAID mirror) chép mọi thay đổi trong vài giây, kể cả dữ liệu hỏng và, tuỳ cấu hình, cả thao tác xoá. Nó bảo vệ trước hỏng phần cứng, không bảo vệ trước sai lầm.
- **Tính nhất quán**: bản copy **crash-consistent** (EBS snapshot của database đang chạy) giống như rút phích điện; database thường tự phục hồi được, nhưng khi cần chắc chắn thì dùng công cụ của chính database.
- **Full, incremental, differential**: công cụ hiện đại (restic, Borg, AWS Backup) lưu mỗi lần backup theo kiểu incremental và khử trùng lặp, nhưng snapshot nào cũng restore độc lập được.

## Backup file với restic

restic mã hoá và **khử trùng lặp** (mỗi khối dữ liệu chỉ lưu một lần, dù bao nhiêu snapshot chứa nó), repo của nó đặt được trên đĩa local, SFTP, S3 hoặc mọi kho tương thích S3.

```bash
export RESTIC_REPOSITORY=s3:s3.ap-southeast-1.amazonaws.com/mycompany-backups/app-server-1
export RESTIC_PASSWORD_FILE=/etc/restic/password     # quyền 600; thông tin đăng nhập S3 lấy từ instance role

restic init
restic backup /srv/app /etc --host app-server-1 --tag daily
restic snapshots
```

`restic init` kết thúc bằng một cảnh báo nên hiểu đúng từng chữ: *"Losing your password means that your data is irrecoverably lost."* (mất mật khẩu là mất dữ liệu vĩnh viễn). Lưu mật khẩu repo trong secret manager, không chỉ trên server.

Từ lần chạy thử (2 MB dữ liệu, giữa các lần chạy đổi một file nhỏ):

```text
$ restic backup /data --tag daily
no parent snapshot found, will read all files
Added to the repository: 1.909 MiB (1.909 MiB stored)
snapshot 5a1c381f saved
$ restic backup /data --tag daily
using parent snapshot 5a1c381f
Files:           0 new,     1 changed,     1 unmodified
Added to the repository: 1.890 KiB (1.312 KiB stored)
snapshot 33f32b07 saved
$ restic backup /data --tag daily --host app-server-1
no parent snapshot found, will read all files
Added to the repository: 0 B   (0 B   stored)
snapshot 752ec280 saved
```

- Lần thứ hai chỉ lưu phần đã đổi, vậy mà snapshot nào cũng restore độc lập được.
- **Parent snapshot**, thứ giúp restic bỏ qua file không đổi mà không cần đọc lại, được tìm theo **host name và đường dẫn**. Lần thứ ba dùng host name mới nên restic đọc lại mọi file; khử trùng lặp vẫn không lưu thêm gì, vì nó áp dụng trên toàn repo. Trong container và job CI host name đổi mỗi lần chạy, nên luôn truyền `--host`.

Tìm và restore:

```bash
restic diff 752ec280 03fe9b35                       # M /data/app/version.txt
restic find version.txt                             # snapshot nào chứa file này
restic restore 752ec280 --target /tmp/restore --include /data/app/version.txt
restic restore latest --target /tmp/restore         # toàn bộ, vào một thư mục nháp
```

Restore vào thư mục nháp rồi chép lại phần cần; restore đè lên dữ liệu đang chạy là cách biến một sự cố thành hai.

Chính sách giữ và kiểm tra sức khoẻ repo:

```bash
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --dry-run   # xem sẽ xoá gì
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune     # xoá và giải phóng chỗ
restic check --read-data-subset=10%    # kiểm cấu trúc và đọc lại 10% dữ liệu
```

- `forget` áp chính sách riêng cho từng nhóm snapshot cùng host và đường dẫn: với `--keep-last 1`, lần chạy thử giữ một snapshot **cho mỗi host**, không phải một snapshot tổng cộng.
- Chạy `check` định kỳ với `--read-data-subset`, để sau vài lần mọi phần của repo đều được đọc lại.
- Lên lịch backup bằng systemd timer thay vì cron, để các lần chạy và lỗi nằm trong journal ([systemd](/vi/knowledge/linux-server-essentials/#dịch-vụ-với-systemd)).

Exit code, mã nào cũng đã được tạo ra trong lần thử; mã khác 0 nào cũng phải báo cho người trực:

| Mã | Ý nghĩa | Thông báo trong lần thử |
|---|---|---|
| 0 | Thành công | `snapshot 33f32b07 saved` |
| 1 | Lỗi nghiêm trọng, không làm gì | `unknown flag: --no-such-flag` |
| 3 | Snapshot đã lưu nhưng thiếu: có file nguồn không đọc được | `Warning: at least one source file could not be read` |
| 10 | Repo không tồn tại | `Fatal: repository does not exist` |
| 11 | Không khoá được repo | `repository is already locked by PID 45` |
| 12 | Sai mật khẩu | `Fatal: wrong password or no key found` |

## Cloud và Kubernetes

- **AWS Backup** gom các kế hoạch backup (lịch, thời gian giữ, chuyển sang lưu trữ lạnh) cho EBS, EC2, RDS, Aurora, EFS, DynamoDB, S3 và nhiều dịch vụ khác, chọn tài nguyên theo tag. Thêm rule **copy sang region khác và tài khoản khác**, cùng một vault có Vault Lock cho bản bất biến.
- **RDS** giữ backup tự động với point-in-time restore trong khoảng thời gian giữ; restore luôn tạo **instance mới với endpoint mới**. Phải tính trước cách trỏ ứng dụng sang đó.
- **S3**: bật **versioning** (ghi đè hay xoá vẫn giữ phiên bản trước), thêm lifecycle rule để phiên bản cũ không phình mãi, và **replicate** sang tài khoản hoặc region khác. Riêng replication không phải backup: thao tác ghi đè được replicate, delete marker cũng vậy nếu bật delete marker replication, nên versioning và Object Lock ở phía đích mới quan trọng.
- **Kubernetes**: manifest lẽ ra đã nằm trong git (GitOps), nên dựng lại được cluster từ đó. **Velero** backup các object API và, qua volume snapshot hoặc copy mức file, cả persistent volume, rồi restore vào cùng cluster hoặc cluster mới. Với cluster tự quản, chụp thêm snapshot etcd (`etcdctl snapshot save`); dịch vụ managed như EKS tự lo etcd.
- **Terraform state** nằm trong một S3 bucket có versioning ([cách dựng](/vi/knowledge/terraform-essentials/#cấu-trúc-project)); chính versioning đó là backup của nó.

## Biết chắc backup đã thật sự diễn ra

Job backup lặng lẽ dừng từ ba tuần trước là kiểu hỏng backup phổ biến nhất.

- **Cảnh báo theo tuổi, không chỉ theo lỗi**: "bản backup thành công mới nhất đã cũ hơn 26 giờ" bắt được job bị crash, không bao giờ khởi động, hay bị tắt lúc bảo trì rồi quên bật lại.
- Với Prometheus, script backup ghi thời điểm thành công gần nhất vào textfile collector của node_exporter, và một rule như `time() - backup_last_success_timestamp_seconds > 26 * 3600` lo phần còn lại ([cảnh báo](/vi/knowledge/prometheus-grafana-loki/#rule-cảnh-báo-có-test-trước-khi-gọi-ai-dậy)).
- Theo dõi cả dung lượng: bản backup bỗng chỉ còn vài kilobyte là "thành công" nhưng nhiều khả năng đã backup một mount trống.

## Restore đã thật sự thử

1. **Lên lịch diễn tập restore** (hằng tháng với dữ liệu quan trọng): restore vào môi trường cách ly, chạy ứng dụng trên đó, kiểm số dòng hoặc checksum.
2. **Bấm giờ.** Thời gian diễn tập, từ lúc "bắt đầu" tới lúc "ứng dụng chạy được", là RTO thật của bạn.
3. **Viết runbook ngay trong lúc diễn tập**: lệnh chính xác, thông tin đăng nhập nằm đâu, ai quyết định. Không ai viết runbook tốt giữa lúc đang sự cố.
4. **Thử restore một file hay một dòng dữ liệu**, không chỉ cả hệ thống; đó là yêu cầu bạn sẽ gặp nhiều nhất.

## Khi có sự cố

| Triệu chứng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| Lần chạy restic nào cũng báo `no parent snapshot found` và lâu như lần đầu | Host name hoặc đường dẫn khác nhau giữa các lần chạy (container, CI) | Truyền `--host` và cùng đường dẫn mỗi lần |
| Exit 11, `repository is already locked` | Một lần chạy khác chưa xong, hoặc lần chạy bị kill để lại lock cũ | Kiểm không còn tiến trình restic nào chạy ở đâu, rồi `restic unlock` |
| Exit 3, snapshot vẫn được lưu | User chạy backup không đọc được vài file, hoặc file biến mất trong lúc chạy | Sửa quyền hoặc chạy bằng user đọc được; tới lúc đó snapshot vẫn thiếu |
| Backup "thành công" nhưng rất nhỏ | Mount nguồn trống hoặc sai đường dẫn | Cảnh báo theo dung lượng lẫn theo tuổi |
| Instance RDS restore xong chạy tốt, ứng dụng vẫn lỗi | Restore tạo endpoint mới | Cập nhật DNS hoặc cấu hình ứng dụng |
| Object bị xoá ở bucket nguồn cũng mất ở bản replica | Bật delete marker replication, và bản replica không có Object Lock | Giữ versioning và Object Lock ở phía đích |
| Restore lâu hơn kế hoạch nhiều | Dữ liệu nằm ở lưu trữ lạnh (các tầng Glacier mất hàng giờ để lấy ra), hoặc băng thông | Đo trong buổi diễn tập; giữ backup gần đây ở tầng ấm |

## Các chiến lược khôi phục sau thảm hoạ

Khi mất cả một region hay data center, AWS mô tả bốn chiến lược, từ rẻ và chậm nhất tới đắt và nhanh nhất:

| Chiến lược | Thứ chạy ở region khôi phục | RPO / RTO thường gặp | Chi phí và công sức |
|---|---|---|---|
| Backup và restore | Không có gì; chỉ copy backup và image sang | Vài giờ / vài giờ tới một ngày | Thấp nhất |
| Pilot light | Dữ liệu được replicate liên tục; compute đã định nghĩa nhưng đang tắt | Vài phút / vài chục phút | Thấp tới trung bình |
| Warm standby | Một bản nhỏ hơn nhưng chạy được của toàn hệ thống | Vài giây tới vài phút / vài phút | Trung bình tới cao |
| Multi-site active/active | Đủ công suất phục vụ traffic ở nhiều region | Gần bằng 0 / gần bằng 0 | Cao nhất, và khó nhất về nhất quán dữ liệu |

Dù chọn chiến lược nào:

- **Infrastructure as code** giúp khôi phục lặp lại được: region khôi phục được dựng từ cùng Terraform, không làm tay.
- **DNS quyết định traffic chuyển nhanh tới đâu**: giữ TTL ngắn cho các record sẽ failover, hoặc dùng record failover có health check.
- **Quyết định trước ai tuyên bố thảm hoạ** và điều gì kích hoạt nó; failover là quyết định kinh doanh không kém quyết định kỹ thuật ([xử lý sự cố](/vi/knowledge/incident-response-postmortem/)).
- **Lên kế hoạch cho đường về.** Quay lại region gốc sau khi nó phục hồi cần cẩn thận như lúc failover, kể cả chép ngược phần dữ liệu đã ghi trong thời gian đó.

## Đi xa hơn

- **Công cụ cho database**: pgBackRest hoặc WAL-G cho point-in-time recovery PostgreSQL trên server tự quản; Litestream cho SQLite.
- **Công cụ backup khác**: Kopia và BorgBackup, khử trùng lặp và mã hoá tương tự restic.
- **AWS Elastic Disaster Recovery** để replicate liên tục ở mức block từ server vào AWS.
- **Game day và chaos engineering**: chủ động làm hỏng có kiểm soát để xem khôi phục có chạy như đã viết không.
- **Backup dữ liệu SaaS** (GitLab, Google Workspace, Jira): nhà cung cấp bảo vệ trước sự cố của họ, không bảo vệ trước việc bạn tự xoá một project.
