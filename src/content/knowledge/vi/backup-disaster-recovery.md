---
title: "Backup và khôi phục sau thảm hoạ: RPO và RTO, backup kẻ tấn công không xoá được, restic, cloud và Kubernetes, và restore đã thật sự thử"
summary: Cách quyết định backup cái gì và phải khôi phục nhanh tới đâu, quy tắc 3-2-1 và tính bất biến, snapshot khác backup thế nào, backup file với restic (kèm output thật), AWS Backup, S3 Object Lock, Kubernetes, giám sát để chắc backup thật sự diễn ra, diễn tập restore, và bốn chiến lược khôi phục sau thảm hoạ cùng những đánh đổi của chúng.
---

Các lệnh restic và output của chúng lấy từ restic 0.20 chạy trong Docker; dữ kiện AWS được đối chiếu với tài liệu AWS và whitepaper "Disaster Recovery of Workloads on AWS". Backup riêng cho database nằm trong [PostgreSQL cho vận hành](/vi/knowledge/postgresql-operations/#backup-restore-được).

## Bắt đầu từ hai con số: RPO và RTO

- **RPO (recovery point objective)**: có thể chấp nhận mất bao nhiêu dữ liệu, tính bằng thời gian. Backup mỗi đêm nghĩa là RPO lên tới 24 giờ: mọi thứ từ lần backup gần nhất đều mất.
- **RTO (recovery time objective)**: dịch vụ được phép ngừng bao lâu trong lúc khôi phục.

Thống nhất hai con số này cho từng hệ thống với người phụ trách phía nghiệp vụ, vì chúng quyết định mọi thứ còn lại:

| Hệ thống | RPO thường gặp | RTO thường gặp | Điều đó kéo theo |
|---|---|---|---|
| Database khách hàng | Vài phút | Dưới một giờ | Lưu WAL liên tục hoặc point-in-time recovery, có standby hoặc đường restore nhanh |
| File người dùng upload (S3) | Vài phút | Vài giờ | Versioning, replicate sang region hoặc tài khoản khác |
| Wiki nội bộ | 24 giờ | Một ngày | Backup mỗi đêm là đủ |
| App server stateless | Không áp dụng | Vài phút | Không có gì để backup: dựng lại từ code, image và IaC |

## Backup cái gì, dựng lại cái gì

- **Backup những gì không tạo lại được**: database, file upload, volume có trạng thái, state của Terraform, secret (từ secret manager), bản export các zone DNS.
- **Dựng lại những gì dựng lại được**: server từ Terraform và Ansible, container từ image, cấu hình từ git. Khả năng dựng lại cũng là một phần của kế hoạch backup, nên cũng phải thử.
- **Liệt kê những thứ việc restore cần tới**: container registry, hệ thống CI, DNS, identity provider, kho secret, và credential để tới được chính các bản backup. Bản backup không tới được trong lúc sự cố, vì key để mở nó nằm trên đúng cái server vừa chết, thì không tính.

## Quy tắc 3-2-1, và vì sao tính bất biến giờ quan trọng

- **3** bản sao dữ liệu, trên **2** loại lưu trữ khác nhau, với **1** bản ở nơi khác (region khác, nhà cung cấp khác).
- Phần bổ sung hiện đại là **1** bản **bất biến hoặc offline**, và **0** lỗi khi thử restore. Ransomware, và kẻ tấn công lấy được credential admin, nhắm vào backup trước tiên. Nếu ai xoá được production cũng xoá được backup, bạn chỉ có một bản, không phải ba.
- Cách làm thực tế trên AWS: copy backup sang **một tài khoản AWS riêng** mà credential của production không đụng tới được, **S3 Object Lock** ở chế độ compliance (không user nào xoá hay ghi đè được phiên bản object đang được bảo vệ trước khi hết thời hạn lưu giữ, kể cả root user), và **AWS Backup Vault Lock** ở chế độ compliance (khi hết thời gian ân hạn, không ai gỡ được lock hay xoá sớm các recovery point).

## Snapshot, replica và backup là những thứ khác nhau

- **Snapshot** trong cùng hệ thống (EBS snapshot, ZFS snapshot, automated backup của RDS) nhanh và tiện, nhưng biến mất cùng tài khoản, region hay hệ thống lưu trữ chứa nó. Phải copy nó ra nơi khác thì mới tính là backup.
- **Replica** (replication của database, replication của S3, RAID mirror) chép mọi thay đổi, kể cả việc xoá và dữ liệu hỏng, chỉ trong vài giây. Nó bảo vệ khỏi hỏng phần cứng, không bảo vệ khỏi sai lầm.
- **Tính nhất quán**: bản sao crash-consistent (EBS snapshot của một database đang chạy) giống như rút dây điện; database thường hồi phục được từ đó, nhưng hãy dùng công cụ của chính database (dump, lưu WAL, PITR) khi cần sự đảm bảo.
- **Full, incremental, differential**: các công cụ hiện đại (restic, Borg, AWS Backup) lưu mỗi lần backup dưới dạng incremental và đã khử trùng lặp, nhưng snapshot nào cũng restore riêng được.

## Backup file với restic

restic mã hoá và khử trùng lặp dữ liệu, và lưu repository trên ổ cục bộ, SFTP, S3 hoặc bất kỳ storage tương thích S3 nào.

```bash
export RESTIC_REPOSITORY=s3:s3.ap-southeast-1.amazonaws.com/mycompany-backups/app-server-1
export RESTIC_PASSWORD_FILE=/etc/restic/password     # quyền 600; credential S3 lấy từ instance role

restic init
restic backup /srv/app /etc --host app-server-1 --tag daily
restic snapshots
```

`restic init` kết thúc bằng một lời cảnh báo nên hiểu đúng theo nghĩa đen: *"Losing your password means that your data is irrecoverably lost."* Hãy lưu mật khẩu repository trong secret manager, không chỉ trên server.

Từ các lần chạy thử:

```text
$ restic backup /data --tag daily        # lần đầu
Added to the repository: 1.910 MiB (1.909 MiB stored)
snapshot 03f4cd3f saved
$ restic backup /data --tag daily        # sau khi sửa một file nhỏ
Added to the repository: 2.191 KiB (1.340 KiB stored)
snapshot 97ec14e6 saved
```

Lần backup thứ hai chỉ lưu phần dữ liệu đã đổi, vậy mà cả hai snapshot đều restore độc lập được. Cả hai lần cũng báo `no parent snapshot found`: restic tìm snapshot trước đó theo **hostname và đường dẫn**, mà mỗi container có một hostname khác nhau. Luôn truyền `--host` khi backup từ container hay job CI; có nó, lần chạy sau báo `using parent snapshot a4f06b0e` và bỏ qua các file không đổi.

Tìm và restore:

```bash
restic diff 03f4cd3f 97ec14e6                         # hai snapshot khác nhau ở đâu
restic find version.txt                               # snapshot nào có chứa một file
restic restore 03f4cd3f --target /tmp/restore --include /data/app/version.txt
restic restore latest --target /tmp/restore           # tất cả, vào một thư mục nháp
```

Restore vào thư mục nháp rồi chép lại phần cần dùng; restore đè lên dữ liệu đang chạy là cách biến một vấn đề thành hai.

Chính sách giữ lại và kiểm tra sức khoẻ:

```bash
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --dry-run   # cái gì sẽ bị xoá
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune     # xoá và giải phóng dung lượng
restic check --read-data-subset=10%    # kiểm cấu trúc và đọc lại 10% dữ liệu
```

- `forget` áp chính sách riêng cho từng nhóm snapshot có cùng host và đường dẫn.
- Chạy `check` định kỳ với `--read-data-subset`, để sau vài lần mọi phần của repository đều được đọc lại.
- Trong script, xử lý mã thoát cho đúng: `0` thành công, `3` backup không đọc được một số file nguồn (snapshot không đầy đủ), `10` repository không tồn tại, `11` không khoá được repository (một lần chạy khác hoặc lock cũ), `12` sai mật khẩu. Mọi mã khác 0 đều nên báo cho ai đó.
- Đặt lịch bằng systemd timer thay cho cron, để lần chạy và lỗi đều nằm trong journal ([systemd](/vi/knowledge/linux-server-essentials/#dịch-vụ-với-systemd)).

## Cloud và Kubernetes

- **AWS Backup** gom các kế hoạch backup (lịch, thời hạn lưu, chuyển sang lưu trữ lạnh) cho EBS, EC2, RDS, Aurora, EFS, DynamoDB, S3 và nhiều dịch vụ khác, chọn tài nguyên theo tag. Thêm rule **copy sang region khác và tài khoản khác**, cùng một vault có Vault Lock cho bản bất biến.
- **RDS** giữ automated backup với point-in-time restore trong khoảng thời hạn lưu; restore luôn **tạo instance mới với endpoint mới**. Hãy tính trước cách trỏ ứng dụng sang đó.
- **S3**: bật **versioning** (ghi đè hay xoá vẫn giữ phiên bản trước), thêm lifecycle rule để phiên bản cũ không phình mãi, và **replicate** sang tài khoản hoặc region khác. Nhớ rằng chỉ replicate thôi thì không phải backup: việc xoá và ghi đè cũng có thể được replicate, vì vậy versioning và Object Lock ở phía đích mới quan trọng.
- **Kubernetes**: manifest lẽ ra đã nằm trong git (GitOps), nên dựng lại cluster từ đó được. **Velero** backup các object của API và, thông qua volume snapshot hoặc chép ở mức file, cả persistent volume, rồi restore chúng vào cluster cũ hoặc cluster mới. Với cluster tự quản lý, snapshot cả etcd (`etcdctl snapshot save`); dịch vụ managed như EKS tự lo etcd.
- **State của Terraform** nằm trong một bucket S3 có versioning ([cách thiết lập](/vi/knowledge/terraform-essentials/#cấu-trúc-project)); versioning đó chính là bản backup của nó.

## Biết chắc backup đã thật sự diễn ra

Job backup lặng lẽ ngừng chạy từ ba tuần trước là cách backup thất bại phổ biến nhất.

- **Cảnh báo theo tuổi, không chỉ theo lỗi**: "bản backup thành công mới nhất đã cũ hơn 26 giờ" bắt được cả job bị crash, job không bao giờ khởi động, và job bị tắt trong lúc bảo trì rồi quên bật lại.
- Với Prometheus, script backup có thể ghi thời điểm thành công gần nhất ra textfile collector của node_exporter, và một cảnh báo như `time() - backup_last_success_timestamp_seconds > 26 * 3600` làm nốt phần còn lại ([cảnh báo](/vi/knowledge/prometheus-grafana-loki/#rule-cảnh-báo-có-test-trước-khi-gọi-ai-dậy)).
- Theo dõi cả dung lượng: một bản backup đột nhiên chỉ còn vài kilobyte vẫn "thành công", nhưng nhiều khả năng đã backup một ổ mount trống.

## Restore đã thật sự thử

- **Lên lịch diễn tập restore** (hằng tháng với dữ liệu quan trọng): restore vào một môi trường tách biệt, khởi động ứng dụng trên đó, kiểm số dòng hoặc checksum, và ghi lại mất bao lâu. Con số đó mới là RTO thật của bạn.
- **Viết runbook ngay trong lúc diễn tập**, với đúng các lệnh, chỗ để credential, và ai là người quyết định. Không ai viết được runbook tốt trong lúc đang có sự cố.
- **Thử restore một file hay một dòng dữ liệu**, không chỉ cả hệ thống; đó là yêu cầu bạn sẽ nhận nhiều nhất.

## Các chiến lược khôi phục sau thảm hoạ

Khi mất cả một region hay data center, AWS mô tả bốn chiến lược, từ rẻ và chậm nhất tới đắt và nhanh nhất:

| Chiến lược | Thứ chạy ở region khôi phục | RPO / RTO thường gặp | Chi phí và công sức |
|---|---|---|---|
| Backup and restore | Không có gì; chỉ có backup và image được chép sang | Vài giờ / vài giờ tới một ngày | Thấp nhất |
| Pilot light | Dữ liệu được replicate liên tục; compute đã định nghĩa sẵn nhưng đang tắt | Vài phút / vài chục phút | Thấp tới trung bình |
| Warm standby | Một bản sao nhỏ hơn nhưng chạy được của toàn hệ thống | Vài giây tới vài phút / vài phút | Trung bình tới cao |
| Multi-site active/active | Chạy đủ công suất và phục vụ traffic ở nhiều region | Gần như bằng 0 / gần như bằng 0 | Cao nhất, và khó nhất về tính nhất quán dữ liệu |

Dù chọn chiến lược nào:

- **Hạ tầng dưới dạng code** là thứ làm việc khôi phục lặp lại được: region khôi phục được dựng từ cùng bộ Terraform, không làm bằng tay.
- **DNS quyết định traffic chuyển nhanh tới đâu**: giữ TTL ngắn cho những bản ghi sẽ failover, hoặc dùng bản ghi failover có health check.
- **Quyết định trước ai là người tuyên bố thảm hoạ** và điều gì kích hoạt nó; failover là quyết định kinh doanh không kém gì quyết định kỹ thuật.
- **Lên kế hoạch cho đường quay về.** Chuyển ngược về region ban đầu sau khi nó hồi phục cần cẩn thận không kém lúc failover, kể cả việc chép ngược phần dữ liệu đã ghi trong thời gian đó.

## Đi xa hơn

- **Công cụ cho database**: pgBackRest hoặc WAL-G cho PITR của PostgreSQL trên server tự quản lý; Litestream cho SQLite.
- **Các công cụ backup khác**: Kopia và BorgBackup, khử trùng lặp và mã hoá tương tự restic.
- **AWS Elastic Disaster Recovery** để replicate liên tục ở mức block các server vào AWS.
- **Game day và chaos engineering**: cố tình làm hỏng hệ thống một cách có kiểm soát để xem việc khôi phục có chạy như đã viết không.
