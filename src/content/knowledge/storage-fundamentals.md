---
title: "Storage fundamentals: IOPS and latency, RAID, LVM, filesystems, block vs file vs object, NFS, and measuring disks honestly"
summary: The vocabulary that explains storage performance (IOPS, throughput, latency, queue depth) with real fio numbers, the path an I/O takes through the kernel, RAID levels and their trade-offs, LVM and its snapshot traps, ext4 versus XFS with defaults you should know, block, file and object storage compared, NFS mount options that protect your data, benchmarking without fooling yourself, and a "disk full but it isn't" troubleshooting table.
category: storage
tags: [Storage, RAID, LVM, Filesystems, NFS, fio]
created: 2026-11-22
---

For anyone who runs databases or servers and needs to understand why a disk is slow or full; it assumes basic Linux ([Linux for ops work](/knowledge/linux-server-essentials/), which also covers growing a disk and fstab). Re-checked on 2026-11-23: the fio numbers were measured on an NVMe SSD with fio 3.39, and the ext4/XFS defaults and the "disk full" outputs come from image files and loop mounts in an Alpine 3.22 container (e2fsprogs 1.47.2, xfsprogs 6.14). RAID and LVM commands follow their man pages; they need root on real block devices and weren't run for this note.

## Performance vocabulary

- **IOPS**: I/O operations per second. Matters for databases and anything doing many small random reads and writes.
- **Throughput**: bytes per second. Matters for backups, streaming, big files. Throughput = IOPS × block size.
- **Latency**: how long one operation takes. What users feel; on fast disks it's measured in microseconds.
- **Queue depth**: how many operations are in flight at once. A disk reaches its IOPS rating only with enough requests queued, like a supermarket with ten tills that's slow when only one customer at a time is allowed in.

Measured on one NVMe SSD:

| Test (fio, `--direct=1`) | Result |
|---|---|
| 4 KiB random read, queue depth 1 | 10.4k IOPS, median latency 84 µs, 99th percentile 104 µs |
| 4 KiB random read, queue depth 32 | 110k IOPS (about 11 times more, same disk) |
| 1 MiB sequential read, queue depth 8 | 3.2 GiB/s |

- With one request at a time, IOPS ≈ 1 / latency (Little's law): 1 / 84 µs ≈ 11.9k.
- The same disk does eleven times the work when it has enough to do in parallel. A database with one busy connection behaves like the first line; one with fifty, like the second.

Cloud volumes follow the same rules with their own limits: an EBS gp3 volume starts at 3,000 IOPS and 125 MiB/s whatever its size, and network-attached storage adds latency compared with a local NVMe ([AWS details](/knowledge/aws-core-services/#ec2-and-ebs)).

## The path of one read

```plaintext
 application: read(fd, buf, 4096)
           │
           ▼
┌──────────────────────┐  hit: served from RAM, disk not
│ page cache (RAM)     │  touched; this is what fio
└──────────┬───────────┘  measures without --direct=1
           │ miss, or O_DIRECT (fio --direct=1)
           ▼
┌──────────────────────┐
│ filesystem           │  ext4, XFS, btrfs: file → blocks
└──────────┬───────────┘
           ▼
┌──────────────────────┐  queue depth = requests waiting
│ block layer queue    │  here at once (iostat: aqu-sz)
└──────────┬───────────┘
           ▼
┌──────────────────────┐  NVMe, SATA SSD, HDD, or a
│ device               │  network volume (EBS, Ceph RBD)
└──────────────────────┘
```

The **page cache** is the RAM Linux uses to keep recently read and written file data. It's why a second read of the same file is fast, why `free` shows little "free" memory on a healthy server, and why benchmarks have to bypass it.

## Benchmarking without fooling yourself

```bash
# Random 4 KiB reads at queue depth 32, bypassing the page cache, on a 1 GiB test file
fio --name=randread --filename=/data/fio.test --size=1G --runtime=30 --time_based \
    --ioengine=libaio --direct=1 --rw=randread --bs=4k --iodepth=32

# Sequential throughput
fio --name=seqread --filename=/data/fio.test --size=1G --runtime=30 --time_based \
    --ioengine=libaio --direct=1 --rw=read --bs=1M --iodepth=8

rm /data/fio.test
```

Three ways a benchmark lies, each reproduced for this note:

- **Measuring memory instead of the disk.** On tmpfs, a filesystem in RAM (`/tmp` on Fedora and many other systems), the queue-depth-1 test reported **334k IOPS**, thirty times the real disk. Check what you're testing with `findmnt -T /path`.
- **Forgetting `--direct=1`.** Reads can come from the page cache, and with `--ioengine=libaio` buffered I/O is synchronous, so `--iodepth=32` is silently ignored: the run without `--direct=1` gave **10.2k IOPS**, the queue-depth-1 number.
- **`dd` is not a benchmark**: one thread, one queue depth, and the page cache in the way unless you add `oflag=direct`.

Test with the block size and queue depth of the real workload, on a file larger than RAM if caching matters, and run write tests only on disks whose data you can afford to lose.

## Block devices and partitions

```bash
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS,MODEL   # the tree of disks, partitions, LVM, RAID
ls -l /dev/disk/by-id/                            # stable names that survive reboots and re-ordering
sudo smartctl -a /dev/nvme0n1                     # health: wear, media errors, temperature
iostat -x 1                                       # per device: r_await/w_await (ms), aqu-sz, %util
```

- Use GPT partition tables, and refer to disks by ID or filesystem UUID rather than `/dev/sdb`, which can change between boots.
- Watch SMART data (reallocated sectors on HDDs; percentage used and media errors on SSDs) so disks are replaced before they fail.
- In `iostat`, `r_await`/`w_await` is the latency the application feels. `%util` near 100% means saturation on an HDD, but an NVMe serves many requests in parallel, so there it only means "busy at some point every interval".

## RAID

| Level | Layout | Usable capacity (n disks) | Survives | Write cost | Use |
|---|---|---|---|---|---|
| 0 | Striping | n | Nothing: one disk lost = all lost | Lowest | Scratch data only |
| 1 | Mirroring | 1 disk | n − 1 disk failures | Each write to every disk | Boot disks, small critical volumes |
| 5 | Striping + one parity | n − 1 | 1 disk | High (read-modify-write) | Avoid with large HDDs |
| 6 | Striping + two parities | n − 2 | 2 disks | Higher | Large HDD arrays |
| 10 | Mirrored pairs, striped | n / 2 | One disk per pair | Low | Databases: fast and resilient |

- **RAID is not a backup.** It survives a disk failure, not a deleted table, ransomware or a controller that corrupts writes ([backups](/knowledge/backup-disaster-recovery/)).
- **Rebuilds are the dangerous time.** Every remaining disk is read end to end; with large HDDs that takes many hours under load, and another failure or an unreadable sector during it can lose the array. That's why RAID 6 or 10 is preferred over RAID 5 on big HDDs.
- Software RAID on Linux (`mdadm`): `cat /proc/mdstat` shows the state and rebuild progress, `sudo mdadm --detail /dev/md0` the members. Alert on degraded arrays.
- In the cloud, a volume like EBS is already replicated inside its availability zone; RAID 0 across volumes is sometimes used for more throughput, never for safety.

## LVM

LVM (Logical Volume Manager) puts a flexible layer between disks and filesystems:

```plaintext
 /dev/nvme1n1    /dev/nvme2n1      physical volumes (PV)
       └───────┬───────┘
               ▼
┌─────────────────────────────┐
│ vg0: pool of extents, 2 TiB │    volume group (VG)
└───┬──────────┬──────────┬───┘
    ▼          ▼          ▼
 lv data    lv logs    free space  logical volumes (LV),
 ext4 /srv  xfs /var   (growth,    each with its own
                       snapshots)  filesystem
```

```bash
sudo pvs; sudo vgs; sudo lvs                       # what exists, and free space in each VG
sudo lvextend -r -L +20G /dev/vg0/data             # grow the LV and its filesystem in one step
sudo lvcreate -s -L 5G -n data-snap /dev/vg0/data  # snapshot, e.g. before an upgrade
sudo lvremove /dev/vg0/data-snap                   # remove it once the change is confirmed
```

- **Snapshots are copy-on-write**: the first write to every block after the snapshot costs an extra copy, so write performance drops while it exists. A classic snapshot that runs out of its reserved space becomes **invalid** and is lost. Use them briefly, around a risky change.
- **Thin provisioning** lets volumes promise more space than the pool has. When the pool really fills up, writes to every thin volume in it stall and then fail. Monitor pool usage (`lvs` shows `Data%`) if you use it.
- Keep some free space in the volume group; it's what makes growing a volume a one-command job at 3 a.m.

## Filesystems

| | ext4 | XFS |
|---|---|---|
| Grow | Online or offline | Online only (`xfs_growfs` on the mount point) |
| Shrink | Offline (`resize2fs`) | No |
| Inodes | Fixed at `mkfs` time: one per 16 KiB by default, one per 32 KiB from 4 TiB and per 64 KiB from 16 TiB | Allocated as needed, up to 25% of the space (`imaxpct=25`) |
| Reserved space | 5% for root by default | None |
| Strengths | Simple, robust, can shrink | Large files and volumes, parallel I/O; RHEL's default |

An **inode** is the record a filesystem keeps for each file or directory (owner, permissions, where the data is); every file needs one, however small. Observed with `mkfs` defaults on a 10 GiB volume:

- ext4 reserved **131,072 blocks (512 MiB, 5%)** for root, so ordinary users see "disk full" while `df` still shows free space. On a large data volume that's a lot of wasted space; `tune2fs -m 1` reduced it to 26,214 blocks (1%).
- ext4 created **655,360 inodes** and can never have more. A volume for millions of small files needs more at creation time (`mkfs.ext4 -i 4096` gave 2,621,440), or XFS.
- An ext4 image grew from 10 to 12 GiB and shrank to 6 GiB offline with `resize2fs`. XFS can only grow, so size XFS volumes for growth.
- **btrfs and ZFS** add checksums on all data (bit rot is detected and, with redundancy, repaired by a scrub), cheap snapshots and compression. ZFS is common on storage servers; btrfs is the default on Fedora and openSUSE.
- The default `relatime` already avoids most access-time writes; `noatime` removes the rest.

## When the disk is "full" but isn't

Each row was reproduced on a 64 MiB ext4 loop mount:

| Symptom | Cause | Check and fix |
|---|---|---|
| `No space left on device` while `df -h` shows 53.7M free | Out of inodes: `df -i` showed `2048 2048 0 100%` | Delete small files (caches, sessions, mail queues) or recreate the filesystem with more inodes |
| `df` says 75% used, `du` says 57K | A deleted file is still open: a 40 MiB log was removed while a process kept it open | `lsof +L1` lists it as `big.log (deleted)`; restart the process or signal it to reopen its logs. Once it exited, `df` went back to 0% |
| Ordinary users can't write, root can, `df` shows a few % free | ext4's reserved blocks | Expected; `tune2fs -m 1` on data volumes |
| `df` or `ls` hangs | An unreachable NFS server with a hard mount | `findmnt -t nfs,nfs4` to find it (next section) |
| Filesystem suddenly read-only | The kernel hit I/O or metadata errors and remounted it (`errors=remount-ro`) | `dmesg` for the device error, check SMART, run `fsck` unmounted |

## Block, file and object storage

| | Block | File | Object |
|---|---|---|---|
| What you get | A raw disk; you put a filesystem on it | A shared filesystem over the network | Objects (key, data, metadata) over HTTP |
| Examples | EBS, iSCSI, Ceph RBD, local disks | NFS, SMB, EFS, CephFS | S3, Ceph RGW, MinIO, R2 |
| Shared by | One server at a time (usually) | Many clients | Any number of clients |
| Semantics | Everything a local disk can do | POSIX: rename, append, locks | Whole-object put/get; no partial update, no rename |
| Good for | Databases, VM disks, anything latency-sensitive | Shared files, home directories, legacy apps | Backups, media, logs, data lakes, static sites |

Choosing wrong is a common source of slowness: a database on NFS, or an application that treats S3 like a filesystem with thousands of tiny objects and directory listings.

## NFS

```bash
showmount -e nfs-server                     # what a server exports (NFSv3)
sudo mount -t nfs4 -o nfsvers=4.1,rsize=1048576,wsize=1048576,hard,timeo=600,retrans=2,noresvport \
  fs-0123.efs.ap-southeast-1.amazonaws.com:/ /mnt/shared
nfsstat -m                                  # the options a mount actually got
```

- **`hard` (the default) retries forever** when the server doesn't answer; processes hang but data stays consistent. **`soft` returns an I/O error** after a timeout, and the `nfs(5)` man page warns it can cause **silent data corruption**. The options above are the ones AWS recommends for EFS.
- Use NFSv4.1 or newer (one port, better locking); `nconnect=N` opens several TCP connections per mount for more throughput on fast networks.
- NFS is slow at metadata: listing or creating many small files costs a network round trip each. Build directories and caches on local disk.

## Going further

- **Ceph**: block, file and object storage from one distributed cluster ([Ceph for operators](/knowledge/ceph-fundamentals/)).
- **ZFS** in depth: pools, vdevs, ARC caching, `zfs send` for replication.
- **Kubernetes storage**: CSI drivers, StorageClasses, Longhorn and Rook-Ceph.
- **NVMe over Fabrics** (NVMe/TCP, NVMe/RDMA): remote disks with near-local latency.
- **Erasure coding** as the space-efficient alternative to replication in distributed storage.
