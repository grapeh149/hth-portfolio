---
title: "Linux cho công việc vận hành: kiểm tra gì và dùng lệnh nào"
summary: Những kiến thức Linux tuần nào cũng gặp khi làm với server. Xử lý máy chậm, tiến trình và tín hiệu, chạy dịch vụ bằng systemd, ổ đĩa đầy, phân quyền và SSH, debug mạng ngay trên máy. Cuối bài có phần nâng cao.
---

Các lệnh dưới đây dành cho bản phân phối dùng systemd: Ubuntu, Debian, RHEL và các bản tương thích, Amazon Linux, Fedora. Nhiều lệnh cần `sudo` mới thấy được tiến trình của user khác hoặc log hệ thống.

## Năm phút đầu tiên với một server có vấn đề

Trước khi restart bất cứ thứ gì, xem lần lượt CPU, bộ nhớ, ổ đĩa, mạng, rồi đến log:

```bash
uptime                    # load average trong 1, 5 và 15 phút
nproc                     # số CPU, để so với load
free -h                   # đọc cột "available"
df -h && df -i            # dung lượng và inode của từng filesystem
vmstat 1 5                # r = chờ CPU, b = kẹt chờ I/O, si/so = swap
iostat -xz 1 3            # %util và r_await/w_await của từng ổ (gói sysstat)
top -o %MEM               # hoặc htop; trong top, P sắp theo CPU, M theo bộ nhớ
ss -tulpn                 # các cổng đang mở và tiến trình đứng sau mỗi cổng
systemctl --failed        # các unit bị lỗi
journalctl -p err -b      # lỗi từ lần khởi động gần nhất
journalctl -k -n 50       # log kernel: OOM killer, lỗi ổ đĩa, card mạng reset
```

Các con số có nghĩa là gì:

- **Load average** đếm các tác vụ đang chạy, đang chờ CPU, hoặc kẹt trong I/O không ngắt được (trạng thái `D`). Hãy so với `nproc`: load 8 trên máy 8 CPU là bận, trên máy 2 CPU là đang xếp hàng. Load cao mà CPU vẫn rảnh thường là do tiến trình đang chờ ổ đĩa hoặc filesystem qua mạng.
- **Bộ nhớ**: Linux dùng RAM trống làm page cache, nên cột `free` gần như lúc nào cũng nhỏ. `available` mới là lượng tiến trình mới còn dùng được. Thiếu bộ nhớ thật sự thể hiện qua swap (`si`/`so` trong `vmstat` lớn hơn 0 một lúc lâu) hoặc OOM kill trong log kernel.
- **Ổ đĩa**: filesystem vẫn còn dung lượng mà không ghi được nữa vì hết inode, thường gặp khi có hàng triệu file nhỏ (session, cache, hàng đợi mail). Vì vậy mới có `df -i` trong danh sách. Trên btrfs lệnh này hiện 0, vì btrfs cấp inode theo nhu cầu.
- **I/O**: trong `iostat`, `%util` gần 100 kèm `await` cao nghĩa là ổ đĩa đang là nút thắt. Với volume trên cloud, kiểm tra thêm xem đã chạm giới hạn IOPS hay throughput của volume chưa.

## Tiến trình và tín hiệu

```bash
ps aux --sort=-%mem | head            # tiến trình tốn bộ nhớ nhất
ps -eo pid,ppid,user,stat,etime,cmd   # PID cha, trạng thái, thời gian đã chạy của mọi tiến trình
pgrep -af nginx                       # PID kèm câu lệnh đầy đủ
pstree -p 1234                        # cây tiến trình dưới một PID
lsof -p 1234                          # file và socket mà tiến trình đang mở
cat /proc/1234/limits                 # giới hạn thật sự đang áp cho tiến trình này
```

Cột `STAT` trong `ps`:

| Trạng thái | Ý nghĩa |
|---|---|
| `R` | Đang chạy, hoặc đang chờ CPU |
| `S` | Đang ngủ chờ sự kiện. Bình thường |
| `D` | Ngủ không ngắt được, thường là đang chờ ổ đĩa hoặc NFS. Không kill được cho tới khi I/O trả về |
| `Z` | Zombie: đã chạy xong nhưng tiến trình cha chưa lấy mã thoát. Sửa hoặc restart tiến trình cha; bản thân zombie không kill được |
| `T` | Bị dừng (Ctrl+Z, hoặc debugger) |

Các tín hiệu hay dùng:

| Tín hiệu | Số | Dùng khi |
|---|---|---|
| `SIGTERM` | 15 | Yêu cầu tiến trình thoát. `kill`, `systemctl stop` và `docker stop` gửi tín hiệu này trước. Ứng dụng có cơ hội xử lý nốt request và dọn dẹp |
| `SIGKILL` | 9 | Kernel kết thúc tiến trình ngay. Không dọn dẹp, không bắt được. Cách cuối cùng |
| `SIGHUP` | 1 | Nhiều daemon (nginx, sshd) đọc lại cấu hình khi nhận tín hiệu này |
| `SIGINT` | 2 | Tín hiệu Ctrl+C gửi đi |

```bash
kill 1234        # SIGTERM
kill -9 1234     # SIGKILL, chỉ khi vài giây sau SIGTERM tiến trình vẫn còn
```

Hai cái bẫy:

- `pkill -f pattern` so với toàn bộ câu lệnh, kể cả shell hay script đang chạy `pkill`. Chạy `pgrep -af pattern` trước và đọc danh sách.
- **"Too many open files"** là giới hạn theo từng tiến trình. Tăng `ulimit -n` trong shell của mình không ảnh hưởng tới dịch vụ đang chạy. Với dịch vụ systemd, đặt `LimitNOFILE=` trong unit, restart, rồi kiểm lại ở `/proc/<pid>/limits`.

## Dịch vụ với systemd

```bash
systemctl status nginx          # trạng thái, PID chính, mấy dòng log mới nhất
systemctl restart nginx
systemctl reload nginx          # đọc lại cấu hình mà không ngắt kết nối, nếu dịch vụ hỗ trợ
systemctl enable --now nginx    # chạy ngay và tự chạy mỗi lần khởi động
systemctl cat nginx             # file unit cùng các drop-in: cấu hình systemd thực sự dùng
systemctl edit nginx            # thêm override thay vì sửa file của gói
systemctl list-timers           # các tác vụ hẹn giờ (cron kiểu systemd)
```

Unit tối thiểu cho ứng dụng của mình:

```ini
# /etc/systemd/system/myapp.service
[Unit]
Description=My app
After=network-online.target
Wants=network-online.target

[Service]
User=myapp
WorkingDirectory=/opt/myapp
EnvironmentFile=/etc/myapp/env
ExecStart=/opt/myapp/bin/server
Restart=on-failure
RestartSec=5
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload        # sau khi tự tạo hoặc sửa file unit
sudo systemctl enable --now myapp
```

- Đừng sửa file unit do gói cài vào `/usr/lib/systemd/system/`, lần cập nhật sau sẽ ghi đè. `systemctl edit` ghi override vào `/etc/systemd/system/<unit>.d/override.conf`, file này không bị cập nhật đụng tới.
- `EnvironmentFile` giữ mật khẩu ngoài file unit và ngoài kết quả `systemctl cat`. Đặt chủ sở hữu `root:root`, quyền `600`; systemd đọc file này trước khi chuyển sang `User=`.
- Không có `Restart=on-failure` thì dịch vụ crash sẽ nằm im cho tới khi có người để ý.

### Đọc log với journalctl

```bash
journalctl -u nginx -f                     # theo dõi một dịch vụ
journalctl -u nginx --since "1 hour ago"
journalctl -u nginx -b -1                  # lần khởi động trước: chuyện gì xảy ra trước khi reboot?
journalctl -p warning --since today        # cảnh báo trở lên, của mọi dịch vụ
journalctl --disk-usage
sudo journalctl --vacuum-size=500M         # thu journal về 500 MB
```

Nếu `journalctl -b -1` báo không có lần khởi động trước, journal chỉ nằm trong RAM (`/run/log/journal`) và mất sau mỗi lần reboot. Tạo thư mục `/var/log/journal`, hoặc đặt `Storage=persistent` trong `/etc/systemd/journald.conf`, rồi restart `systemd-journald`. `SystemMaxUse=` trong cùng file giới hạn dung lượng.

## Ổ đĩa và filesystem

```bash
lsblk -f                                    # ổ đĩa, phân vùng, filesystem, điểm mount
findmnt                                     # cái gì đang mount ở đâu, với tuỳ chọn nào
du -xh -d1 / 2>/dev/null | sort -h | tail   # thư mục lớn nhất trên filesystem gốc
sudo lsof +L1                               # file đã xoá nhưng vẫn đang được mở
```

### Khi ổ đĩa đầy

1. `df -h` cho biết filesystem nào đầy.
2. Đi dần xuống bằng `du -xh -d1 <thư mục> | sort -h`. Cờ `-x` giữ `du` trong đúng filesystem đó. Thủ phạm quen thuộc: `/var/log`, `/var/lib/docker`, journal, core dump, kernel cũ, file bỏ quên trong `/tmp`.
3. Nếu tổng `du` tìm được nhỏ hơn nhiều so với con số của `df`, có tiến trình đang giữ một file đã bị xoá. Thường là file log ai đó xoá bằng `rm` trong khi ứng dụng vẫn ghi vào. `lsof +L1` liệt kê các file này. Dung lượng chỉ được trả lại khi tiến trình đóng file hoặc restart; muốn giải phóng ngay thì chạy `: > /proc/<pid>/fd/<fd>`.

Muốn làm rỗng file log mà ứng dụng vẫn đang ghi, hãy truncate thay vì xoá: `truncate -s 0 app.log`.

Với file log do ứng dụng tự ghi, thêm một rule logrotate:

```text
# /etc/logrotate.d/myapp
/var/log/myapp/*.log {
    daily
    rotate 14
    compress
    missingok
    notifempty
    copytruncate
}
```

`copytruncate` dành cho ứng dụng không tự mở lại file log được. Ứng dụng làm được việc đó, như nginx với tín hiệu trong `postrotate`, thì không cần. Chạy thử rule mà không đổi gì: `sudo logrotate -d /etc/logrotate.d/myapp`.

### Mở rộng ổ đĩa trên VM cloud

Nhiều image cloud tự mở rộng phân vùng gốc khi khởi động (cloud-init). Với server không muốn reboot, hoặc với ổ dữ liệu, hãy tăng dung lượng volume trên console rồi chạy:

```bash
lsblk                                   # ổ đã lớn hơn, phân vùng thì chưa
sudo growpart /dev/nvme0n1 1            # mở rộng phân vùng 1 (gói cloud-guest-utils trên Ubuntu, cloud-utils-growpart trên RHEL)
sudo resize2fs /dev/nvme0n1p1           # ext4 nhận tên thiết bị
sudo xfs_growfs -d /                    # XFS nhận điểm mount
df -h /
```

Với LVM, mở rộng physical volume, rồi mở rộng logical volume cùng filesystem trong một bước:

```bash
sudo growpart /dev/nvme0n1 2
sudo pvresize /dev/nvme0n1p2
sudo lvextend -r -l +100%FREE /dev/vg0/data    # -r mở rộng luôn filesystem
```

### Tự mount khi khởi động với /etc/fstab

```text
UUID=3f1c0e9a-7b2d-4c55-9e1a-2b6f0d8c4a71  /data  ext4  defaults,nofail  0  2
```

- Dùng `UUID` lấy từ `lsblk -f`, không dùng `/dev/sdb` hay `/dev/nvme1n1`. Tên thiết bị có thể đổi giữa các lần khởi động.
- `nofail` cho server khởi động bình thường kể cả khi thiếu ổ đó. Không có nó, chỉ cần một volume dữ liệu bị tháo ra là máy có thể kẹt ở emergency mode, mà trên VM cloud thì nghĩa là không SSH vào được.
- Kiểm tra file trước khi reboot: `sudo findmnt --verify`, rồi `sudo mount -a`.

## User, phân quyền và SSH

### Phân quyền

`-rw-r----- app app config.yml`: chủ sở hữu đọc và ghi được, nhóm `app` đọc được, những người còn lại không có quyền gì.

Với thư mục, `r` cho xem danh sách tên bên trong, `w` cho tạo và xoá file bên trong, `x` cho đi vào và truy cập mọi thứ bên trong. Tiến trình cần quyền `x` trên mọi thư mục dọc theo đường dẫn. Khi gặp "Permission denied", xem cả đường dẫn một lượt:

```bash
namei -l /srv/app/config/config.yml
```

Các quyền nên thuộc lòng: `600` cho secret và private key, `644` cho file thường, `755` cho thư mục và script, `640` cho file cấu hình mà một nhóm cần đọc.

- Sau `usermod -aG docker deploy`, user phải đăng nhập lại (hoặc chạy `newgrp docker`) thì nhóm mới có hiệu lực. Thiếu `-a`, `usermod -G` sẽ thay toàn bộ các nhóm khác của user.
- `sudo -l` cho biết mình được chạy gì bằng sudo. Sửa quy tắc sudo bằng `visudo`, hoặc đặt vào `/etc/sudoers.d/<tên>` rồi kiểm file đó bằng `sudo visudo -cf /etc/sudoers.d/<tên>`. Sai cú pháp trong sudoers có thể khiến không ai dùng được sudo nữa.

### SSH

```bash
ssh-keygen -t ed25519 -C "laptop"                  # tạo cặp khoá mới
ssh-copy-id -i ~/.ssh/id_ed25519.pub deploy@server
ssh -v deploy@server                               # khoá nào được thử, vì sao đăng nhập lỗi
ssh -J bastion deploy@10.0.1.20                    # đi qua bastion host
```

Khai báo host trong `~/.ssh/config`, sau đó chỉ cần gõ `ssh prod-app`:

```text
Host bastion
    HostName bastion.example.com
    User ubuntu

Host prod-app
    HostName 10.0.1.20
    User deploy
    ProxyJump bastion
```

- Nếu server không nhận khoá, kiểm tra quyền. sshd từ chối khoá khi `~/.ssh` hoặc `authorized_keys` mà người khác ghi được, nên dùng `700` cho thư mục và `600` cho file. Phía server ghi lý do trong `journalctl -u sshd` (`-u ssh` trên Ubuntu).
- Để tắt đăng nhập bằng mật khẩu, đặt `PasswordAuthentication no` và `PermitRootLogin no` trong một file ở `/etc/ssh/sshd_config.d/`. sshd giữ giá trị đầu tiên nó đọc được, nên đặt tên file sao cho đứng đầu khi sắp xếp, ví dụ `10-hardening.conf`. Kiểm bằng `sudo sshd -t`, xem giá trị đang có hiệu lực bằng `sudo sshd -T | grep -i passwordauthentication`, reload sshd, rồi thử ở một phiên **thứ hai** trước khi đóng phiên đang dùng.

### SELinux trên RHEL và Fedora

Khi quyền trông có vẻ đúng mà vẫn bị từ chối, có thể SELinux đang chặn:

```bash
getenforce                                     # Enforcing, Permissive hoặc Disabled
sudo ausearch -m AVC -ts recent                # những gì SELinux vừa chặn
ls -Z /srv/www                                 # nhãn của các file
sudo restorecon -Rv /srv/www                   # đặt lại nhãn theo đúng policy
sudo setsebool -P httpd_can_network_connect 1  # ví dụ: cho nginx proxy tới cổng backend
```

Nguyên nhân hay gặp nhất: `mv` giữ nguyên nhãn cũ của file, còn `cp` gán cho bản sao nhãn của thư mục đích. Với đường dẫn tự đặt, khai báo một lần bằng `semanage fcontext -a -t httpd_sys_content_t "/srv/www(/.*)?"` rồi chạy `restorecon`. Hãy sửa nhãn hoặc boolean, đừng tắt SELinux.

## Mạng nhìn từ máy chủ

```bash
ip -br addr                     # card mạng và địa chỉ, mỗi card một dòng
ip route                        # bảng định tuyến
ip route get 10.0.2.15          # gói tin tới IP đó sẽ đi qua card và gateway nào
ss -tlnp                        # cổng TCP đang lắng nghe và tiến trình tương ứng
ss -tn state established '( dport = :5432 )'   # các kết nối đang mở tới PostgreSQL
resolvectl status               # DNS server đang dùng (systemd-resolved)
```

Máy này có tới được dịch vụ kia không?

```bash
nc -zv db.internal 5432
timeout 3 bash -c '</dev/tcp/db.internal/5432' && echo open    # khi không có nc
curl -v https://api.example.com/health
curl -so /dev/null -w 'dns %{time_namelookup}  connect %{time_connect}  tls %{time_appconnect}  first byte %{time_starttransfer}  total %{time_total}\n' https://example.com
sudo tcpdump -ni any port 5432  # gói tin có tới nơi không?
```

Dòng `curl -w` tách một request chậm thành các phần DNS, kết nối TCP, TLS và chờ server trả lời, để biết nên đào vào phần nào.

Thông báo lỗi cho biết nên tìm ở đâu:

- **Connection refused**: máy đích có trả lời, nhưng không có gì lắng nghe ở cổng đó (hoặc firewall đang reject thay vì drop). Chạy `ss -tlnp` trên server.
- **Timeout**: gói tin bị bỏ ở đâu đó trên đường đi. Thường là firewall, security group hoặc network ACL trên cloud, hoặc thiếu route.
- **Chỉ lắng nghe trên `127.0.0.1`**: nếu `ss -tlnp` hiện `127.0.0.1:8080` thì chỉ client trên chính máy đó kết nối được. Bind vào `0.0.0.0` hoặc IP private khi máy khác cần dùng.
- **Name or service not known, could not resolve host**: lỗi DNS. Xem [Debug DNS](/vi/knowledge/dns-debugging-cloudflare/).

Firewall trên máy: `sudo firewall-cmd --list-all` (RHEL, Fedora), `sudo ufw status verbose` (Ubuntu), `sudo nft list ruleset` (rule thật nằm bên dưới cả hai). Trên VM cloud, security group còn đứng trước tất cả những thứ này.

Phần khái niệm đứng sau các lệnh này (CIDR, định tuyến, NAT, trạng thái TCP, MTU, thiết kế VPC) nằm trong [Networking căn bản](/vi/knowledge/networking-fundamentals/).

## Đọc log và viết script

```bash
tail -F /var/log/nginx/access.log                # theo dõi, kể cả sau khi log được rotate
grep -E 'ERROR|FATAL' app.log | tail -n 20
grep -rn 'proxy_pass' /etc/nginx/                # tìm trong cả cây cấu hình
zgrep ' 502 ' /var/log/nginx/access.log.*.gz     # tìm trong log cũ đã nén

# mã trạng thái trong access log của nginx, nhiều nhất lên đầu
awk '{print $9}' access.log | sort | uniq -c | sort -rn
# 10 IP client gọi nhiều nhất
awk '{print $1}' access.log | sort | uniq -c | sort -rn | head
# log dạng JSON: chỉ lấy lỗi, chỉ lấy nội dung
jq -r 'select(.level == "error") | .msg' app.log
```

`less +F file` theo dõi file giống `tail -f`. Bấm Ctrl+C để dừng theo dõi và tìm bằng `/`, bấm `F` để theo dõi tiếp.

### Script hỏng thì phải báo

```bash
#!/usr/bin/env bash
set -euo pipefail        # dừng khi có lỗi, khi dùng biến chưa đặt, khi một lệnh trong pipe lỗi
trap 'echo "failed at line $LINENO" >&2' ERR

backup_dir="/backup/$(date +%F)"
mkdir -p "$backup_dir"   # luôn đặt biến trong ngoặc kép
```

- Không có `pipefail`, `pg_dump app | gzip > app.sql.gz` vẫn được tính là thành công dù `pg_dump` lỗi, vì chỉ mã thoát của `gzip` được kiểm. Tới hôm cần bản backup mới phát hiện ra.
- Chạy [ShellCheck](https://www.shellcheck.net/) với mọi script trước khi commit. Nó bắt được biến thiếu ngoặc kép, điều kiện viết sai và những lỗi chỉ lộ ra khi gặp đầu vào lạ.
- Cron chạy job với `PATH` tối thiểu và không có môi trường đăng nhập. Dùng đường dẫn đầy đủ, và ghi output ra đâu đó (`>> /var/log/backup.log 2>&1`) để lỗi không lặng lẽ trôi qua.

## Đi xa hơn

Khi phần cơ bản đã thành thói quen, những chủ đề sau đáng để đầu tư, xếp đại khái theo mức độ hay dùng tới:

- **Một phương pháp cho việc phân tích hiệu năng.** [USE method](https://www.brendangregg.com/usemethod.html) của Brendan Gregg: với mỗi tài nguyên, kiểm mức sử dụng (utilization), mức bão hoà (saturation) và lỗi (errors). Trang [Linux performance](https://www.brendangregg.com/linuxperf.html) của ông chỉ ra công cụ cho từng phần của hệ thống.
- **Pressure stall information (PSI).** `/proc/pressure/cpu`, `memory` và `io` cho biết tỉ lệ thời gian các tác vụ phải đứng chờ tài nguyên đó. Nó trả lời câu "máy có đang thiếu tài nguyên không?" trực tiếp hơn load average, và systemd-oomd dựa vào nó để ra quyết định.
- **Công cụ eBPF.** `bcc-tools` và `bpftrace` theo dõi kernel trực tiếp mà tốn rất ít tài nguyên: `execsnoop` (tiến trình sống ngắn), `opensnoop` (file nào đang được mở), `biolatency` (phân bố độ trễ ổ đĩa), `tcpretrans` (gói TCP phải gửi lại). Hữu ích khi các công cụ quen thuộc chỉ cho biết có gì đó chậm mà không nói vì sao.
- **`perf` và flame graph** để xem thời gian CPU bị tiêu ở đâu trong một tiến trình.
- **cgroups v2 và namespace.** Tính năng kernel đứng sau giới hạn tài nguyên của systemd (`systemctl set-property myapp.service MemoryMax=1G`, `systemd-cgtop`) và đứng sau container. Xem [Docker thực chiến](/vi/knowledge/docker-essentials/).
- **Tinh chỉnh kernel bằng `sysctl`.** Các tham số như `net.core.somaxconn`, `vm.swappiness` hay `fs.inotify.max_user_watches` đặt trong `/etc/sysctl.d/*.conf` và áp dụng bằng `sudo sysctl --system`. Mỗi lần đổi một tham số, rồi đo.
- **Lưu trữ.** Snapshot LVM, RAID phần mềm với `mdadm`, ưu nhược điểm giữa ext4 và XFS, sau đó là lưu trữ phân tán như Ceph.
- **Mạng bên trong máy.** Network namespace (`ip netns`), bridge, VLAN, bonding, `nftables` và traffic control (`tc`). Trong cụm HPC: RDMA và InfiniBand.
- **Quản lý cấu hình.** Ansible, để mọi thứ ở trên được áp dụng giống nhau trên mọi server thay vì làm tay.
- **Sách.** *How Linux Works* của Brian Ward cho nền tảng, *Systems Performance* của Brendan Gregg để đi sâu.
