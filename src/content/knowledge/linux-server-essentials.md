---
title: "Linux for ops work: what to check and which commands to use"
summary: The Linux knowledge that comes up week after week on servers. Triage a slow machine, deal with processes and signals, run services with systemd, fix a full disk, sort out permissions and SSH, and debug the network from the host. Advanced topics at the end.
category: system
tags: [Linux, systemd, Bash, SSH, Troubleshooting]
created: 2026-11-22
---

The commands below are for systemd-based distributions: Ubuntu, Debian, RHEL and its clones, Amazon Linux, Fedora. Many of them need `sudo` to show other users' processes or the system logs.

## The first five minutes on a sick server

Before restarting anything, look at CPU, memory, disk and network in that order, then the logs:

```bash
uptime                    # load average over 1, 5 and 15 minutes
nproc                     # number of CPUs, to compare with the load
free -h                   # read the "available" column
df -h && df -i            # disk space and inodes per filesystem
vmstat 1 5                # r = waiting for CPU, b = blocked on I/O, si/so = swap
iostat -xz 1 3            # per-disk %util and r_await/w_await (package sysstat)
top -o %MEM               # or htop; in top, P sorts by CPU and M by memory
ss -tulpn                 # listening ports and the process behind each one
systemctl --failed        # units that failed
journalctl -p err -b      # errors since the last boot
journalctl -k -n 50       # kernel messages: OOM killer, disk errors, NIC resets
```

What the numbers mean:

- **Load average** counts tasks that are running, waiting for a CPU, or stuck in uninterruptible I/O (state `D`). Compare it with `nproc`: a load of 8 on 8 CPUs is busy, on 2 CPUs it's a queue. High load while the CPU sits idle usually means processes are waiting on a disk or a network filesystem.
- **Memory**: Linux fills spare RAM with page cache, so the `free` column is almost always small. `available` is what new processes can still get. Real memory pressure shows up as swap activity (`si`/`so` above 0 for a while in `vmstat`) or as OOM kills in the kernel log.
- **Disk**: a filesystem can have free space and still refuse writes because it ran out of inodes, which happens with millions of small files (sessions, cache, a mail queue). That's why `df -i` is on the list. On btrfs it shows 0, because btrfs allocates inodes as it goes.
- **I/O**: in `iostat`, `%util` close to 100 together with a high `await` means the disk is the bottleneck. On cloud volumes, also check whether you've reached the volume's IOPS or throughput limit.

## Processes and signals

```bash
ps aux --sort=-%mem | head            # biggest memory users
ps -eo pid,ppid,user,stat,etime,cmd   # parent PID, state and running time of every process
pgrep -af nginx                       # PIDs with their full command lines
pstree -p 1234                        # the process tree under a PID
lsof -p 1234                          # files and sockets a process has open
cat /proc/1234/limits                 # the limits this running process actually has
```

The `STAT` column in `ps`:

| State | Meaning |
|---|---|
| `R` | Running, or waiting for a CPU |
| `S` | Sleeping until something happens. Normal |
| `D` | Uninterruptible sleep, usually waiting on disk or NFS. Can't be killed until the I/O returns |
| `Z` | Zombie: it has finished, but its parent hasn't collected the exit status. Fix or restart the parent; the zombie itself can't be killed |
| `T` | Stopped (Ctrl+Z, or a debugger) |

The signals you'll actually send:

| Signal | Number | Use |
|---|---|---|
| `SIGTERM` | 15 | Asks the process to exit. Sent first by `kill`, `systemctl stop` and `docker stop`. The app can finish its requests and clean up |
| `SIGKILL` | 9 | The kernel ends the process immediately. No cleanup, can't be caught. Last resort |
| `SIGHUP` | 1 | Many daemons (nginx, sshd) reload their config when they get it |
| `SIGINT` | 2 | What Ctrl+C sends |

```bash
kill 1234        # SIGTERM
kill -9 1234     # SIGKILL, only if the process is still there a few seconds after SIGTERM
```

Two traps:

- `pkill -f pattern` matches against the whole command line, and that can include the shell or script that runs `pkill`. Run `pgrep -af pattern` first and read the list.
- **"Too many open files"** is a per-process limit. Raising `ulimit -n` in your shell does nothing for a service that's already running. For a systemd service, set `LimitNOFILE=` in the unit, restart it, and confirm in `/proc/<pid>/limits`.

## Services with systemd

```bash
systemctl status nginx          # state, main PID, the latest log lines
systemctl restart nginx
systemctl reload nginx          # re-read config without dropping connections, if the service supports it
systemctl enable --now nginx    # start now and at every boot
systemctl cat nginx             # the unit file plus its drop-ins: what systemd really uses
systemctl edit nginx            # add an override instead of editing the packaged file
systemctl list-timers           # scheduled jobs (systemd's version of cron)
```

A minimal unit for your own app:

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
sudo systemctl daemon-reload        # after creating or editing a unit file by hand
sudo systemctl enable --now myapp
```

- Don't edit the unit files that packages install under `/usr/lib/systemd/system/`, because the next update overwrites them. `systemctl edit` writes an override to `/etc/systemd/system/<unit>.d/override.conf`, which survives updates.
- `EnvironmentFile` keeps passwords out of the unit file and out of `systemctl cat`. Give it owner `root:root` and mode `600`; systemd reads it before it switches to `User=`.
- Without `Restart=on-failure`, a service that crashes stays down until someone notices.

### Logs with journalctl

```bash
journalctl -u nginx -f                     # follow one service
journalctl -u nginx --since "1 hour ago"
journalctl -u nginx -b -1                  # the previous boot: what happened before the reboot?
journalctl -p warning --since today        # warnings and worse, from every service
journalctl --disk-usage
sudo journalctl --vacuum-size=500M         # shrink the journal to 500 MB
```

If `journalctl -b -1` says there is no previous boot, the journal only lives in memory (`/run/log/journal`) and is lost at every reboot. Create `/var/log/journal`, or set `Storage=persistent` in `/etc/systemd/journald.conf`, then restart `systemd-journald`. `SystemMaxUse=` in the same file caps its size.

## Disks and filesystems

```bash
lsblk -f                                    # disks, partitions, filesystems, mount points
findmnt                                     # what is mounted where, with which options
du -xh -d1 / 2>/dev/null | sort -h | tail   # biggest directories on the root filesystem
sudo lsof +L1                               # files that were deleted but are still open
```

### When the disk is full

1. `df -h` shows which filesystem is full.
2. Walk down with `du -xh -d1 <dir> | sort -h`. The `-x` keeps `du` on that one filesystem. The usual suspects are `/var/log`, `/var/lib/docker`, the journal, core dumps, old kernels and forgotten files in `/tmp`.
3. If what `du` finds adds up to much less than what `df` reports, a process is holding a deleted file open. Typically it's a log someone removed with `rm` while the app kept writing to it. `lsof +L1` lists these files. The space comes back when the process closes the file or restarts; to free it right away, run `: > /proc/<pid>/fd/<fd>`.

To empty a log that an app is still writing, truncate it instead of deleting it: `truncate -s 0 app.log`.

For log files your app writes itself, add a logrotate rule:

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

`copytruncate` is for apps that can't reopen their log file. Apps that can, such as nginx with a signal in `postrotate`, don't need it. Try a rule without changing anything: `sudo logrotate -d /etc/logrotate.d/myapp`.

### Growing a disk on a cloud VM

Many cloud images grow the root partition by themselves at boot (cloud-init). On a server you don't want to reboot, or for a data disk, enlarge the volume in the console and then:

```bash
lsblk                                   # the disk is bigger, its partition isn't yet
sudo growpart /dev/nvme0n1 1            # grow partition 1 (cloud-guest-utils on Ubuntu, cloud-utils-growpart on RHEL)
sudo resize2fs /dev/nvme0n1p1           # ext4 takes the device
sudo xfs_growfs -d /                    # XFS takes the mount point
df -h /
```

With LVM, grow the physical volume, then the logical volume and its filesystem in one step:

```bash
sudo growpart /dev/nvme0n1 2
sudo pvresize /dev/nvme0n1p2
sudo lvextend -r -l +100%FREE /dev/vg0/data    # -r also grows the filesystem
```

### Mounting at boot with /etc/fstab

```text
UUID=3f1c0e9a-7b2d-4c55-9e1a-2b6f0d8c4a71  /data  ext4  defaults,nofail  0  2
```

- Use the `UUID` from `lsblk -f`, not `/dev/sdb` or `/dev/nvme1n1`. Device names can change between boots.
- `nofail` lets the server boot even when that disk is missing. Without it, a detached data volume can leave the machine stuck in emergency mode, and on a cloud VM that means no SSH.
- Check the file before you reboot: `sudo findmnt --verify`, then `sudo mount -a`.

## Users, permissions and SSH

### Permissions

`-rw-r----- app app config.yml`: the owner can read and write, the group `app` can read, everyone else gets nothing.

On a directory, `r` lets you list the names in it, `w` lets you create and delete files in it, and `x` lets you enter it and reach anything inside. A process needs `x` on every directory along the path. When you get "Permission denied", look at the whole path at once:

```bash
namei -l /srv/app/config/config.yml
```

Modes worth knowing by heart: `600` for secrets and private keys, `644` for ordinary files, `755` for directories and scripts, `640` for config a group should be able to read.

- After `usermod -aG docker deploy`, the user has to log in again (or run `newgrp docker`) before the new group counts. Without `-a`, `usermod -G` replaces all of the user's other groups.
- `sudo -l` shows what you're allowed to run with sudo. Edit sudo rules with `visudo`, or put them in `/etc/sudoers.d/<name>` and check that file with `sudo visudo -cf /etc/sudoers.d/<name>`. A syntax error in sudoers can lock everyone out of sudo.

### SSH

```bash
ssh-keygen -t ed25519 -C "laptop"                  # new key pair
ssh-copy-id -i ~/.ssh/id_ed25519.pub deploy@server
ssh -v deploy@server                               # which keys are tried, and why the login fails
ssh -J bastion deploy@10.0.1.20                    # through a bastion host
```

Put hosts in `~/.ssh/config` and `ssh prod-app` is all you type:

```text
Host bastion
    HostName bastion.example.com
    User ubuntu

Host prod-app
    HostName 10.0.1.20
    User deploy
    ProxyJump bastion
```

- If the server ignores your key, check permissions. sshd refuses keys when `~/.ssh` or `authorized_keys` is writable by anyone else, so use `700` for the directory and `600` for the file. The server's side of the story is in `journalctl -u sshd` (`-u ssh` on Ubuntu).
- To turn off password logins, put `PasswordAuthentication no` and `PermitRootLogin no` in a file under `/etc/ssh/sshd_config.d/`. sshd keeps the first value it reads, so give the file a name that sorts early, like `10-hardening.conf`. Check with `sudo sshd -t`, confirm the effective value with `sudo sshd -T | grep -i passwordauthentication`, reload sshd, and test in a **second** session before you close the one you're in.

### SELinux on RHEL and Fedora

When the permissions look right and access is still denied, SELinux may be the one saying no:

```bash
getenforce                                     # Enforcing, Permissive or Disabled
sudo ausearch -m AVC -ts recent                # what SELinux denied recently
ls -Z /srv/www                                 # labels on the files
sudo restorecon -Rv /srv/www                   # reset labels to what the policy expects
sudo setsebool -P httpd_can_network_connect 1  # e.g. allow nginx to proxy to a backend port
```

The most common cause: `mv` keeps a file's old label, while `cp` gives the copy the label of the target directory. For a custom path, register it once with `semanage fcontext -a -t httpd_sys_content_t "/srv/www(/.*)?"` and run `restorecon`. Fix the label or the boolean; don't switch SELinux off.

## Networking from the host

```bash
ip -br addr                     # interfaces and addresses, one line each
ip route                        # routing table
ip route get 10.0.2.15          # which interface and gateway a packet to that IP would use
ss -tlnp                        # listening TCP ports and their processes
ss -tn state established '( dport = :5432 )'   # open connections to PostgreSQL
resolvectl status               # DNS servers in use (systemd-resolved)
```

Can this machine reach that service?

```bash
nc -zv db.internal 5432
timeout 3 bash -c '</dev/tcp/db.internal/5432' && echo open    # when nc isn't installed
curl -v https://api.example.com/health
curl -so /dev/null -w 'dns %{time_namelookup}  connect %{time_connect}  tls %{time_appconnect}  first byte %{time_starttransfer}  total %{time_total}\n' https://example.com
sudo tcpdump -ni any port 5432  # do the packets arrive at all?
```

The `curl -w` line splits a slow request into DNS, TCP connect, TLS and waiting for the server, so you know which part to dig into.

The error message tells you where to look:

- **Connection refused**: the host answered, but nothing is listening on that port (or a firewall rule rejects instead of dropping). Run `ss -tlnp` on the server.
- **Timeout**: packets are dropped somewhere on the way. Usually a firewall, a cloud security group or network ACL, or a missing route.
- **Listening on `127.0.0.1` only**: if `ss -tlnp` shows `127.0.0.1:8080`, only local clients can connect. Bind to `0.0.0.0` or the private IP when other hosts need the service.
- **Name or service not known, could not resolve host**: it's DNS. See [DNS debugging](/knowledge/dns-debugging-cloudflare/).

Host firewalls: `sudo firewall-cmd --list-all` (RHEL, Fedora), `sudo ufw status verbose` (Ubuntu), `sudo nft list ruleset` (the rules underneath both). On a cloud VM, the security group sits in front of all of them.

The concepts behind these commands (CIDR, routing, NAT, TCP states, MTU, VPC design) are in [Networking fundamentals](/knowledge/networking-fundamentals/).

## Reading logs and writing scripts

```bash
tail -F /var/log/nginx/access.log                # follow, and keep following after rotation
grep -E 'ERROR|FATAL' app.log | tail -n 20
grep -rn 'proxy_pass' /etc/nginx/                # search a whole config tree
zgrep ' 502 ' /var/log/nginx/access.log.*.gz     # search rotated, compressed logs

# status codes in an nginx access log, most frequent first
awk '{print $9}' access.log | sort | uniq -c | sort -rn
# top 10 client IPs
awk '{print $1}' access.log | sort | uniq -c | sort -rn | head
# JSON logs: errors only, message only
jq -r 'select(.level == "error") | .msg' app.log
```

`less +F file` follows a file like `tail -f`. Press Ctrl+C to stop following and search with `/`, then `F` to follow again.

### Scripts that fail loudly

```bash
#!/usr/bin/env bash
set -euo pipefail        # stop on errors, on unset variables, and on failures inside pipes
trap 'echo "failed at line $LINENO" >&2' ERR

backup_dir="/backup/$(date +%F)"
mkdir -p "$backup_dir"   # always quote variables
```

- Without `pipefail`, `pg_dump app | gzip > app.sql.gz` counts as a success even when `pg_dump` fails, because only the exit code of `gzip` is checked. You find out on the day you need the backup.
- Run [ShellCheck](https://www.shellcheck.net/) on every script before you commit it. It catches unquoted variables, broken tests and other bugs that only show up with unusual input.
- Cron runs jobs with a minimal `PATH` and no login environment. Use full paths, and send the output somewhere (`>> /var/log/backup.log 2>&1`) so a failure isn't silent.

## Going further

Once the basics are routine, these are worth the time, roughly in order of how often they pay off:

- **A method for performance work.** Brendan Gregg's [USE method](https://www.brendangregg.com/usemethod.html): for every resource, check utilization, saturation and errors. His [Linux performance](https://www.brendangregg.com/linuxperf.html) page maps the tools to each part of the system.
- **Pressure stall information.** `/proc/pressure/cpu`, `memory` and `io` show the share of time tasks spent stalled waiting for that resource. It answers "is this machine starved?" more directly than load average, and it's what systemd-oomd acts on.
- **eBPF tools.** `bcc-tools` and `bpftrace` trace the kernel live with little overhead: `execsnoop` (short-lived processes), `opensnoop` (which files get opened), `biolatency` (a histogram of disk latency), `tcpretrans` (TCP retransmits). Useful when the usual tools say something is slow but not why.
- **`perf` and flame graphs** to see where the CPU time goes inside a process.
- **cgroups v2 and namespaces.** The kernel features behind systemd resource limits (`systemctl set-property myapp.service MemoryMax=1G`, `systemd-cgtop`) and behind containers. See [Docker in practice](/knowledge/docker-essentials/).
- **Kernel tuning with `sysctl`.** Settings like `net.core.somaxconn`, `vm.swappiness` or `fs.inotify.max_user_watches` go in `/etc/sysctl.d/*.conf` and take effect with `sudo sysctl --system`. Change one at a time and measure.
- **Storage.** LVM snapshots, software RAID with `mdadm`, the trade-offs between ext4 and XFS, then distributed storage such as Ceph.
- **Networking inside the host.** Network namespaces (`ip netns`), bridges, VLANs, bonding, `nftables` and traffic control (`tc`). In HPC clusters: RDMA and InfiniBand.
- **Configuration management.** Ansible, so all of the above is applied the same way on every server instead of by hand.
- **Books.** *How Linux Works* by Brian Ward for the foundations, *Systems Performance* by Brendan Gregg for depth.
