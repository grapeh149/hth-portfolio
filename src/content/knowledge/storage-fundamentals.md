---
title: "Storage fundamentals: IOPS and latency, RAID, LVM, filesystems, block vs file vs object, NFS, and measuring disks honestly"
summary: The vocabulary that explains storage performance (IOPS, throughput, latency, queue depth) with real fio numbers, RAID levels and their trade-offs, LVM and its snapshot traps, ext4 versus XFS with defaults you should know, block, file and object storage compared, NFS mount options that protect your data, and how to benchmark without fooling yourself.
category: storage
tags: [Storage, RAID, LVM, Filesystems, NFS, fio]
created: 2026-11-22
---

The fio numbers below were measured on an NVMe SSD with fio 3.41; the ext4 and XFS defaults come from `mkfs` and `dumpe2fs`/`xfs_db` on test images (e2fsprogs 1.47). RAID and LVM commands follow their man pages and need root on real block devices. Growing a disk and fstab are covered in [Linux for ops work](/knowledge/linux-server-essentials/#disks-and-filesystems).

## Performance vocabulary

- **IOPS**: I/O operations per second. Matters for databases and anything doing many small random reads and writes.
- **Throughput**: bytes per second. Matters for backups, streaming, big files. Throughput = IOPS × block size.
- **Latency**: how long one operation takes. What users feel; on fast disks it's measured in microseconds.
- **Queue depth**: how many operations are in flight at once. A disk can only reach its IOPS rating with enough requests queued; a single thread waiting for each read before issuing the next gets a fraction of it.

Measured on one NVMe SSD:

| Test (fio, `--direct=1`) | Result |
|---|---|
| 4 KiB random read, queue depth 1 | 10.3k IOPS, median latency 85 µs, 99th percentile 112 µs |
| 4 KiB random read, queue depth 32 | 113k IOPS (11 times more, same disk) |
| 1 MiB sequential read, queue depth 8 | 3.2 GiB/s |

The first line shows the relation between the three numbers (Little's law): with one request at a time, IOPS ≈ 1 / latency, and 1 / 85 µs ≈ 11.7k. The second shows why queue depth matters: the same disk does eleven times the work when it has enough to do in parallel. A database with one busy connection behaves like the first line; one with fifty, like the second.

Cloud volumes follow the same rules with their own limits: an EBS gp3 volume starts at 3,000 IOPS and 125 MiB/s whatever its size, and network-attached storage adds latency compared with a local NVMe ([AWS details](/knowledge/aws-core-services/#ec2-and-ebs)).

## Benchmarking without fooling yourself

```bash
# Random 4 KiB reads at queue depth 32, bypassing the page cache, on a 1 GiB test file
fio --name=randread --filename=/data/fio.test --size=1G --runtime=30 --time_based \
    --ioengine=libaio --direct=1 --rw=randread --bs=4k --iodepth=32

# Sequential throughput
fio --name=seqread --filename=/data/fio.test --size=1G --runtime=30 --time_based \
    --ioengine=libaio --direct=1 --rw=read --bs=1M --iodepth=8
```

Three ways the tests for this note went wrong before they went right:

- **Measuring memory instead of the disk.** The first run used a directory under `/tmp`, which on Fedora (and many other systems) is **tmpfs**, in RAM. It reported 351k IOPS at queue depth 1 and 7 GiB/s. Check with `findmnt -T /path` what you're actually testing.
- **Forgetting `--direct=1`.** Without it, reads can come from the page cache and you measure RAM again. With `--ioengine=libaio`, there's a second effect: buffered I/O is synchronous, so `--iodepth=32` is silently ignored. The run without `--direct=1` gave 10.2k IOPS, the same as queue depth 1.
- **`dd` is not a benchmark**: one thread, one queue depth, and the page cache in the way unless you add `oflag=direct`.

Test with the block size and queue depth of the real workload, on a file larger than RAM if caching matters, and only on disks whose data you can afford to lose if you run write tests.

## Block devices and partitions

```bash
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS,MODEL   # the tree of disks, partitions, LVM, RAID
ls -l /dev/disk/by-id/                            # stable names that survive reboots and re-ordering
sudo smartctl -a /dev/nvme0n1                     # health: wear, media errors, temperature
```

Use GPT partition tables, refer to disks by ID or filesystem UUID rather than `/dev/sdb`, and watch SMART data (reallocated sectors on HDDs, percentage used and media errors on SSDs) so disks are replaced before they fail.

## RAID

| Level | Layout | Usable capacity (n disks) | Survives | Write cost | Use |
|---|---|---|---|---|---|
| 0 | Striping | n | Nothing: one disk lost = all lost | Lowest | Scratch data only |
| 1 | Mirroring | 1 disk | n − 1 disk failures | Each write to every disk | Boot disks, small critical volumes |
| 5 | Striping + one parity | n − 1 | 1 disk | High (read-modify-write) | Avoid with large HDDs |
| 6 | Striping + two parities | n − 2 | 2 disks | Higher | Large HDD arrays |
| 10 | Mirrored pairs, striped | n / 2 | One disk per pair | Low | Databases: fast and resilient |

- **RAID is not a backup.** It survives a disk failure, not a deleted table, ransomware or a controller that corrupts writes ([backups](/knowledge/backup-disaster-recovery/)).
- **Rebuilds are the dangerous time.** Every remaining disk is read end to end; with large HDDs that takes many hours under load, and another failure or an unreadable sector during it can lose the array. That's why RAID 5 on big HDDs is discouraged and RAID 6 or 10 preferred.
- Software RAID on Linux (`mdadm`): `cat /proc/mdstat` shows the state and rebuild progress, `sudo mdadm --detail /dev/md0` the members. Alert on degraded arrays.
- In the cloud, a volume like EBS is already replicated inside its availability zone; RAID 0 across volumes is sometimes used for more throughput, never for safety.

## LVM

LVM puts a flexible layer between disks and filesystems: **physical volumes** (disks or partitions) form a **volume group**, from which you carve **logical volumes**.

```bash
sudo pvs; sudo vgs; sudo lvs                       # what exists, and free space in each VG
sudo lvextend -r -L +20G /dev/vg0/data             # grow the LV and its filesystem in one step
sudo lvcreate -s -L 5G -n data-snap /dev/vg0/data  # snapshot, e.g. before an upgrade
```

- **Snapshots are copy-on-write**: the first write to every block after the snapshot costs an extra copy, so write performance drops while it exists. A classic snapshot that runs out of its reserved space becomes **invalid** and is lost. Use them briefly (around a risky change) and remove them afterwards.
- **Thin provisioning** lets volumes promise more space than the pool has. When the pool really fills up, writes fail across every thin volume in it. Monitor pool usage (`lvs` shows `Data%`) if you use it.
- Keep some free space in the volume group; it's what makes growing a volume a one-command job at 3 a.m.

## Filesystems

| | ext4 | XFS |
|---|---|---|
| Grow | Online or offline | Online only (`xfs_growfs` on the mount point) |
| Shrink | Offline (`resize2fs`) | No |
| Inodes | Fixed at `mkfs` time (one per 16 KiB by default; one per 32 or 64 KiB on volumes of 4 TiB or 16 TiB and up) | Allocated as needed (up to 25% of space by default) |
| Reserved space | 5% for root by default | None |
| Strengths | Simple, robust, can shrink | Large files and volumes, parallel I/O; RHEL's default |

Observed with `mkfs` defaults on a 10 GiB volume:

- ext4 reserved **131,072 blocks (512 MiB, 5%)** for root, so ordinary users see "disk full" while `df` still shows free space. On a large data volume that's a lot of wasted space; `tune2fs -m 1 /dev/…` reduced it to 1%.
- ext4 created **655,360 inodes** and can never have more. A volume for millions of small files needs more at creation time (`mkfs.ext4 -i 4096` gave 2,621,440), or XFS, which allocates them dynamically. "No space left on device" with free space in `df -h` is almost always this (`df -i`).
- An ext4 image grew from 10 to 12 GiB and shrank to 6 GiB offline with `resize2fs`; XFS has only `xfs_growfs`, so size XFS volumes for growth, never for shrinking.
- **btrfs and ZFS** add checksums on all data (bit rot is detected and, with redundancy, repaired by a scrub), cheap snapshots and compression. ZFS is common for storage servers; btrfs is the default on Fedora and SUSE.
- Mount data volumes with `noatime` (or the default `relatime`) to avoid a write on every read.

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
sudo mount -t nfs4 -o hard,nfsvers=4.1,rsize=1048576,wsize=1048576,noresvport \
  fs-0123.efs.ap-southeast-1.amazonaws.com:/ /mnt/shared
nfsstat -m                                  # the options a mount actually got
```

- **`hard` (the default) retries forever** when the server doesn't answer; processes hang but data stays consistent. **`soft` returns an I/O error** after a timeout, and the NFS man page warns it can cause **silent data corruption**. AWS recommends `hard` for EFS for the same reason.
- Use NFSv4.1 or newer (one port, better locking); `nconnect=N` opens several TCP connections per mount for more throughput on fast networks.
- NFS is slow at metadata: listing or creating many small files costs a network round trip each. Build directories and caches on local disk.
- Hanging `df` or `ls` on a client usually means an unreachable NFS server with a hard mount: `findmnt -t nfs,nfs4` shows which one.

## Going further

- **Ceph**: block, file and object storage from one distributed cluster ([Ceph for operators](/knowledge/ceph-fundamentals/)).
- **ZFS** in depth: pools, vdevs, ARC caching, `zfs send` for replication.
- **Kubernetes storage**: CSI drivers, StorageClasses, Longhorn and Rook-Ceph.
- **NVMe over Fabrics** (NVMe/TCP, NVMe/RDMA): remote disks with near-local latency, the building block of modern storage networks.
- **Erasure coding** as the space-efficient alternative to replication in distributed storage.
