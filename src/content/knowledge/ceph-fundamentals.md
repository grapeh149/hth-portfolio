---
title: "Ceph for operators: architecture, pools and placement groups, reading health, capacity, and safe maintenance"
summary: How Ceph stores data with RADOS, CRUSH and placement groups, what size and min_size really do (with a write that blocks on purpose), replication versus erasure coding, how to read health and PG states, the capacity thresholds that stop writes, maintenance without rebalancing storms, and the design rules that keep a cluster healthy.
category: storage
tags: [Ceph, Distributed storage, RBD, CephFS, Object storage]
created: 2026-11-22
---

The commands and outputs here come from a single-node Ceph 19 (Squid) demo cluster in a container; defaults and newer behavior were checked against the current Ceph documentation, which covers Ceph 21 (Umbrella, released October 2026) and 20 (Tentacle). Squid reaches end of life on December 2, 2026, so clusters still on 19 should plan their upgrade. For the storage basics underneath (IOPS, RAID, block versus file versus object), see [Storage fundamentals](/knowledge/storage-fundamentals/).

## How Ceph is built

- **RADOS** is the core: a distributed object store. Everything else is built on top of it.
- **OSDs** (object storage daemons), usually one per disk, store the data, replicate it to other OSDs, and recover it when a disk or host fails.
- **MONs** (monitors) keep the authoritative cluster maps and must form a majority (quorum). Run 3 or 5, never an even number, on separate hosts.
- **MGR** (manager) runs the dashboard, metrics, the PG autoscaler, the balancer and the orchestrator (cephadm).
- Three interfaces on top of RADOS: **RBD** (block devices for VMs and Kubernetes volumes), **CephFS** (a POSIX filesystem, with **MDS** daemons for metadata) and **RGW** (an S3- and Swift-compatible object gateway).
- **CRUSH** is the algorithm that computes where data lives from the cluster map. There's no central lookup table: clients compute the location themselves and talk directly to the OSDs, which is what lets Ceph scale. CRUSH rules also enforce **failure domains**, for example "no two copies on the same host".

## Pools, placement groups and replication

Data goes into **pools**. A pool is split into **placement groups (PGs)**, and CRUSH maps each PG to a set of OSDs. You can see the whole chain for a single object:

```bash
ceph osd pool create app-data
ceph osd pool application enable app-data rbd
rados -p app-data put greeting /tmp/hello.txt
ceph osd map app-data greeting
# osdmap e8 pool 'app-data' (1) object 'greeting' -> pg 1.e59e945d (1.0) -> up ([0], p0) acting ([0], p0)
```

The object hashed to PG `1.0`, which lives on OSD 0 (the primary, `p0`). With more OSDs, `up` and `acting` would list one OSD per copy.

- **`size`** is the number of copies. **`min_size`** is the number of copies that must be available for the PG to accept I/O. Production defaults are `size 3`, `min_size 2`.
- The **PG autoscaler** (on by default) adjusts each pool's PG count as data grows; in the test it raised `app-data` from 1 to 32 PGs on its own. You rarely set PG numbers by hand any more.

### What min_size does, demonstrated

The demo cluster has one OSD but pools want two copies. With `min_size 1`, I/O continues on the single copy:

```text
1 pgs: 1 active+undersized+degraded; ... 1/2 objects degraded (50.000%)
```

With `min_size 2`, the PG stops being `active`, and **writes block** until enough copies are back:

```text
$ ceph osd pool set app-data min_size 2
1 pgs: 1 undersized+degraded+peered; ...
$ timeout 10 rados -p app-data put second /tmp/hello.txt
rados put exit code: 124 (124 = blocked until timeout)
```

That's the point of `min_size`: Ceph prefers stopping I/O to accepting a write that exists in only one place. Never run production with `min_size 1` on a `size 2` or `size 3` pool to "keep things running"; a single further failure during that window loses the writes.

### Replication or erasure coding

| | Replicated (size 3) | Erasure coded (k=4, m=2) |
|---|---|---|
| Raw space per 1 TB of data | 3 TB | 1.5 TB |
| Survives | 2 failures | 2 failures (m) |
| Write cost | Low | Higher CPU and latency; small partial writes are expensive |
| Minimum failure domains | 3 | 6 (k + m) |
| Good for | RBD for databases and VMs, CephFS metadata, anything latency-sensitive | RGW object data, backups, large cold data |

```bash
ceph osd erasure-code-profile set k4m2 k=4 m=2 crush-failure-domain=host
ceph osd erasure-code-profile get k4m2
```

With `crush-failure-domain=host`, a k=4, m=2 profile needs at least six hosts. On the Ceph 19 demo the profile used `plugin=jerasure`; the current documentation shows the default erasure-coded profile as `k=2 m=2` with `plugin=isa`, and Ceph 21 deprecates the SHEC and CLAY plugins.

## Reading health

```bash
ceph -s                 # overall status: health, daemons, PG summary, I/O
ceph health detail      # every warning with its code and the objects involved
ceph osd tree           # CRUSH hierarchy: root > host > osd, with up/down and weights
ceph pg stat            # PG states in one line
ceph pg dump_stuck      # PGs stuck in a non-clean state
ceph crash ls           # recent daemon crashes (ceph crash info <id> for details)
```

Health is `HEALTH_OK`, `HEALTH_WARN` or `HEALTH_ERR`, and every warning has a code you can search for. The demo started with:

```text
HEALTH_WARN OSD count 1 < osd_pool_default_size 2
[WRN] TOO_FEW_OSDS: OSD count 1 < osd_pool_default_size 2
```

PG states, from good to worrying:

| State | Meaning |
|---|---|
| `active+clean` | All copies present and consistent. The goal |
| `undersized` | Fewer copies than `size` exist (an OSD is down or there aren't enough failure domains) |
| `degraded` | Some objects have fewer copies than they should; recovery will fix it |
| `recovering`, `backfilling`, `remapped` | Data is being copied to restore redundancy or rebalance; expect extra load |
| `peered` without `active` | Fewer than `min_size` copies are available: **I/O to this PG is blocked** |
| `inconsistent` | A scrub found copies that differ. Find out why (often a bad disk; check `dmesg` and SMART) before running `ceph pg repair` |
| `stale` | The OSDs responsible haven't reported in; the PG's state is unknown |
| `down`, `incomplete` | Ceph can't find enough history or copies to bring the PG up. Stop and investigate carefully; this is where data loss happens |

**Slow ops** warnings (`SLOW_OPS`) mean requests waiting too long on an OSD, usually an overloaded or failing disk, or network trouble between OSDs.

## Capacity

```bash
ceph df          # raw capacity, and per pool STORED, USED and MAX AVAIL
ceph osd df      # usage per OSD; look for outliers
ceph balancer status
```

- **Thresholds** (defaults, from the OSD map): **nearfull at 85%** (a warning), **backfillfull at 90%** (no more data is moved onto that OSD), **full at 95%** (writes to affected pools stop). A single full OSD is enough to stop writes, which is why uneven usage matters.
- **`MAX AVAIL` per pool** already accounts for replication or erasure coding, and for the fullest OSD the pool uses. It's the number to watch, not raw free space.
- **Keep room to recover.** With three hosts, losing one means its data has to be re-created on the other two. If they don't have the space, recovery stalls in `backfill_toofull`. Plan to stay below roughly 70% raw usage on small clusters.
- The **balancer** module (enabled by default) evens out PGs across OSDs. Large differences in `ceph osd df` usually mean wrong CRUSH weights or very different disk sizes.

## Maintenance without a rebalancing storm

When an OSD is down for 10 minutes (the default `mon_osd_down_out_interval`), Ceph marks it **out** and starts copying its data elsewhere. For a planned reboot, that's wasted work and load.

```bash
ceph osd set noout          # down OSDs won't be marked out
# ... reboot or service one host, wait for its OSDs to come back up
ceph -s                     # wait for all PGs active+clean before the next host
ceph osd unset noout
```

- With cephadm, `ceph orch host maintenance enter <host>` and `ceph orch host maintenance exit <host>` do the same for one host and stop its daemons cleanly.
- **One failure domain at a time.** Never take down a second host while PGs are still recovering from the first.
- **Replacing a failed disk** (cephadm): `ceph orch osd rm <id> --replace` drains the OSD and keeps its ID reserved for the new disk. It doesn't ask for confirmation.
- **Upgrades** with cephadm: `ceph orch upgrade start --ceph-version <version>` upgrades daemons in a safe order; health will show `HEALTH_WARN` during the upgrade. Read the release notes first: some releases change defaults or deprecate features.

## Using the storage

```bash
# Block (RBD)
rbd create app-data/vol1 --size 1G
rbd info app-data/vol1                     # size, features (layering, exclusive-lock, object-map...)
rbd snap create app-data/vol1@before-upgrade
rbd snap ls app-data/vol1
```

- **RBD** volumes are used by VMs (OpenStack, Proxmox, libvirt) and Kubernetes through the **Ceph CSI** driver, often deployed with **Rook**. A volume should be mapped read-write by one client at a time.
- **CephFS** gives a shared POSIX filesystem; `ceph fs status` shows MDS state and clients.
- **RGW** exposes S3: create users with `radosgw-admin user create`, then use any S3 client. Bucket policies, versioning and lifecycle rules work as in S3 for the common cases.

## Design rules that prevent most problems

- **At least as many failure domains as copies**: three hosts for `size 3`, six for k=4, m=2 with a host failure domain, and spare capacity to recover from losing one.
- **Odd number of MONs** (3 or 5) on separate hosts and power.
- **Network**: fast (25 GbE or more for production), redundant, and ideally a separate cluster network for replication and recovery traffic. Network trouble shows up as slow ops and flapping OSDs.
- **Disks**: present drives directly (HBA or JBOD, no RAID controller); with HDDs, put BlueStore's DB/WAL on SSD or NVMe. Avoid mixing very different disk sizes in one CRUSH tree.
- **Memory**: each OSD targets 4 GiB by default (`osd_memory_target`); size hosts for the number of OSDs plus headroom.
- **Monitoring**: enable the MGR Prometheus module (`ceph mgr module enable prometheus`, port 9283) and alert on health status, nearfull OSDs, down OSDs, slow ops and inactive PGs ([Prometheus](/knowledge/prometheus-grafana-loki/)).

## Going further

- **Rook** to run Ceph on Kubernetes, and Ceph CSI for consuming it from pods.
- **Multi-site**: RGW multisite replication and RBD mirroring for disaster recovery between clusters.
- **Performance tuning**: CRUSH device classes (separate SSD and HDD pools), BlueStore settings, and benchmarking with `rados bench` and fio's RBD engine.
- **Crimson**, the next-generation OSD (tech preview), and NVMe-oF gateways for exposing RBD as NVMe over the network.
- The Ceph documentation's "Troubleshooting PGs" and "Health checks" pages, which explain every health code.
