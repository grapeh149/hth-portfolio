---
title: "Ceph for operators: architecture, pools and placement groups, reading health, capacity, and safe maintenance"
summary: How Ceph stores data with RADOS, CRUSH and placement groups, what size and min_size really do (with a write that blocks on purpose), replication versus erasure coding, how to read health and PG states, the capacity thresholds that stop writes, maintenance without rebalancing storms, a symptom-to-cause table, and the design rules that keep a cluster healthy.
category: storage
tags: [Ceph, Distributed storage, RBD, CephFS, Object storage]
created: 2026-11-22
---

For operators who run or are about to inherit a Ceph cluster; it assumes the storage basics in [Storage fundamentals](/knowledge/storage-fundamentals/) (IOPS, RAID, block versus file versus object). The commands and outputs come from a single-node Ceph 19.2 (Squid) demo cluster in a container, re-run on 2026-11-23. Release dates and newer defaults were checked against the Ceph documentation in November 2026: Ceph 21 (Umbrella) was released on 2026-10-28, 20 (Tentacle) is still supported, and Squid's estimated end of life is **2026-12-02**, so clusters on 19 should plan their upgrade. cephadm commands (`ceph orch …`) need a cephadm-managed cluster and weren't run here.

## How Ceph is built

- **RADOS** is the core: a distributed object store. Everything else is built on top of it.
- **OSDs** (object storage daemons), usually one per disk, store the data, replicate it to other OSDs, and recover it when a disk or host fails.
- **MONs** (monitors) keep the authoritative cluster maps and must form a majority (**quorum**) to work. Run 3 or 5 on separate hosts: 3 tolerate one failure, 5 tolerate two, and a fourth adds nothing over three.
- **MGR** (manager) runs the dashboard, metrics, the PG autoscaler, the balancer and the orchestrator (cephadm).
- Three interfaces on top of RADOS: **RBD** (block devices for VMs and Kubernetes volumes), **CephFS** (a POSIX filesystem, with **MDS** daemons for metadata) and **RGW** (an S3- and Swift-compatible object gateway).
- **CRUSH** is the algorithm that computes where data lives from the cluster map. There's no central lookup table: clients compute the location themselves and talk directly to the OSDs, which is what lets Ceph scale. CRUSH rules also enforce **failure domains**, for example "no two copies on the same host".

```plaintext
 client (RBD, CephFS, RGW, librados)
   1. get the cluster maps from the MONs
   2. object name ──hash──▶ PG 7.0
   3. CRUSH(PG 7.0, map) ──▶ [osd.7, osd.3, osd.12]
   4. talk directly to the primary, osd.7
                     │
                     ▼
┌──────────┐    ┌──────────┐    ┌──────────┐
│ host A   │    │ host B   │    │ host C   │
│ osd.3  ◀─┼────┼─ osd.7  ─┼────┼▶ osd.12  │
│ (copy)   │    │ primary  │    │ (copy)   │
└──────────┘    └──────────┘    └──────────┘
 failure domain = host: one copy per host; the primary
 acknowledges a write once every copy in the acting set
 has it
```

Think of a library without a catalog: every reader knows the rule that turns a book's title into a shelf number, so nobody queues at a front desk.

## Pools, placement groups and replication

Data goes into **pools**. A pool is split into **placement groups (PGs)**, buckets of objects that move and recover together, and CRUSH maps each PG to a set of OSDs. You can see the whole chain for a single object:

```bash
echo hello > /tmp/hello.txt
ceph osd pool create app-data
ceph osd pool application enable app-data rbd
rados -p app-data put greeting /tmp/hello.txt
ceph osd map app-data greeting
# osdmap e19 pool 'app-data' (7) object 'greeting' -> pg 7.e59e945d (7.0) -> up ([0], p0) acting ([0], p0)
```

The object hashed to PG `7.0` (pool 7, PG 0), which lives on OSD 0, the primary (`p0`). With more OSDs, `up` and `acting` would list one OSD per copy.

- **`size`** is the number of copies. **`min_size`** is the number of copies that must be available for the PG to accept I/O. The built-in defaults are `size 3` and `min_size 2`; the demo container sets `size 2`.
- The **PG autoscaler** (on by default) adjusts each pool's PG count as data grows; in the test it raised `app-data` from 1 to 32 PGs within seconds. You rarely set PG numbers by hand any more.

### What min_size does, demonstrated

The demo cluster has one OSD but its pools want two copies. With `min_size 1`, I/O continues on the single copy:

```text
21 pgs: 11 active+undersized+degraded, 10 active+undersized; ... 218/436 objects degraded (50.000%)
```

With `min_size 2`, the PG stops being `active`, and **writes block** until enough copies are back:

```text
$ ceph osd pool set app-data min_size 2
$ ceph health detail
    pg 7.0 is undersized+degraded+peered, acting [0]
$ timeout 10 rados -p app-data put second /tmp/hello.txt
[exit 124]          # 124 = killed by timeout: the write never completed
```

That's the point of `min_size`: Ceph prefers stopping I/O to accepting a write that exists in only one place. Never lower it to 1 on a `size 2` or `size 3` pool to "keep things running"; a single further failure during that window loses the writes.

### Replication or erasure coding

**Erasure coding** splits each object into k data chunks plus m parity chunks, like RAID 6 spread over hosts; any k of the k + m chunks rebuild the object.

| | Replicated (size 3) | Erasure coded (k=4, m=2) |
|---|---|---|
| Raw space per 1 TB of data | 3 TB | 1.5 TB |
| Survives | 2 failures | 2 failures (m) |
| Write cost | Low | Higher CPU and latency; small partial writes are expensive |
| Minimum failure domains | 3 | 6 (k + m) |
| Good for | RBD for databases and VMs, CephFS metadata, anything latency-sensitive | RGW object data, backups, large cold data |

```bash
ceph osd erasure-code-profile set k4m2 k=4 m=2 crush-failure-domain=host
ceph osd erasure-code-profile get k4m2      # k=4, m=2, plugin=jerasure on Ceph 19
```

With `crush-failure-domain=host`, a k=4, m=2 profile needs at least six hosts. On Ceph 19 both new profiles and the `default` profile (k=2, m=2) used `plugin=jerasure`; the current documentation shows `plugin=isa` as the default, says the Jerasure library is no longer maintained, and recommends ISA-L for new pools.

## Reading health

```bash
ceph -s                 # overall status: health, daemons, PG summary, I/O
ceph health detail      # every warning with its code and the objects involved
ceph osd tree           # CRUSH hierarchy: root > host > osd, with up/down and weights
ceph pg stat            # PG states in one line
ceph pg dump_stuck      # PGs stuck in a non-clean state
ceph crash ls           # recent daemon crashes (ceph crash info <id> for details)
```

Health is `HEALTH_OK`, `HEALTH_WARN` or `HEALTH_ERR`, and every warning has a code you can search for in the documentation's "Health checks" page. The demo started with:

```text
HEALTH_WARN Degraded data redundancy: 217/434 objects degraded (50.000%), 10 pgs degraded; OSD count 1 < osd_pool_default_size 2
[WRN] PG_DEGRADED: Degraded data redundancy: 217/434 objects degraded (50.000%), 10 pgs degraded
    pg 2.0 is active+undersized+degraded, acting [0]
[WRN] TOO_FEW_OSDS: OSD count 1 < osd_pool_default_size 2
```

PG states, from good to worrying:

| State | Meaning |
|---|---|
| `active+clean` | All copies present and consistent. The goal |
| `undersized` | Fewer copies than `size` exist (an OSD is down or there aren't enough failure domains) |
| `degraded` | Some objects have fewer copies than they should; recovery will fix it |
| `peering` | The OSDs of a PG are agreeing on its state; normal for a few seconds after a change |
| `recovering`, `backfilling`, `remapped` | Data is being copied to restore redundancy or rebalance; expect extra load |
| `peered` without `active` | Fewer than `min_size` copies are available: **I/O to this PG is blocked** |
| `inconsistent` | A scrub found copies that differ. Find out why (often a bad disk; check `dmesg` and SMART) before running `ceph pg repair` |
| `stale` | The OSDs responsible haven't reported in; the PG's state is unknown |
| `down`, `incomplete` | Ceph can't find enough history or copies to bring the PG up. Stop and investigate carefully; this is where data loss happens |

## Capacity

```bash
ceph df          # raw capacity, and per pool STORED, USED and MAX AVAIL
ceph osd df      # usage per OSD; look for outliers (VAR far from 1.00)
ceph balancer status
```

- **Thresholds** (defaults, from `ceph osd dump`): **nearfull 0.85** (a warning), **backfillfull 0.9** (no more data is moved onto that OSD), **full 0.95** (writes to affected pools stop). A single full OSD is enough to stop writes, which is why uneven usage matters.
- **`MAX AVAIL` per pool** already accounts for replication or erasure coding, and for the fullest OSD the pool uses. It's the number to watch, not raw free space.
- **Keep room to recover.** With three hosts, losing one means its data has to be re-created on the other two. If they don't have the space, recovery stalls in `backfill_toofull`. Plan to stay below roughly 70% raw usage on small clusters.
- The **balancer** module (on by default, mode `upmap`) evens out PGs across OSDs; it waits while objects are degraded (`"Some objects (0.500000) are degraded; try again later"`). Large differences in `ceph osd df` usually mean wrong CRUSH weights or very different disk sizes.

## Maintenance without a rebalancing storm

When an OSD has been down for 10 minutes (`mon_osd_down_out_interval`, 600 seconds), Ceph marks it **out** and starts copying its data elsewhere. For a planned reboot, that's wasted work and load.

1. `ceph osd set noout`: down OSDs won't be marked out (`ceph health detail` shows `OSDMAP_FLAGS: noout flag(s) set` as a reminder).
2. Reboot or service one host, and wait for its OSDs to come back `up`.
3. `ceph -s`: wait until all PGs are `active+clean` before touching the next host.
4. `ceph osd unset noout` when the last host is done.

- With cephadm, `ceph orch host maintenance enter <host>` and `ceph orch host maintenance exit <host>` do the same for one host and stop its daemons cleanly.
- **One failure domain at a time.** Never take down a second host while PGs are still recovering from the first.
- **Replacing a failed disk** (cephadm): `ceph orch osd rm <id> --replace` drains the OSD and keeps its ID reserved for the new disk. It doesn't ask for confirmation.
- **Upgrades** with cephadm: `ceph orch upgrade start --ceph-version <version>` upgrades daemons in a safe order; health shows `HEALTH_WARN` during the upgrade. Read the release notes first: some releases change defaults or deprecate features.

## Using the storage

```bash
# Block (RBD)
rbd create app-data/vol1 --size 1G
rbd info app-data/vol1                     # features: layering, exclusive-lock, object-map, fast-diff, deep-flatten
rbd snap create app-data/vol1@before-upgrade
rbd snap ls app-data/vol1
```

- **RBD** volumes are used by VMs (OpenStack, Proxmox, libvirt) and Kubernetes through the **Ceph CSI** driver, often deployed with **Rook**. A volume should be mapped read-write by one client at a time.
- **CephFS** gives a shared POSIX filesystem; `ceph fs status` shows MDS state, clients and the pools behind it.
- **RGW** exposes S3: create users with `radosgw-admin user create`, then use any S3 client. Bucket policies, versioning and lifecycle rules work as in S3 for the common cases.

## When something is wrong

| Symptom | Likely cause | What to do |
|---|---|---|
| Clients hang on writes, PGs show `peered` without `active` | Fewer than `min_size` copies up | Bring the OSDs or host back; don't lower `min_size` |
| `SLOW_OPS` warnings, high latency | An overloaded or failing disk, or network trouble between OSDs | `ceph osd perf` for the slow OSD, then SMART and `dmesg` on its host; check packet loss and MTU on the cluster network |
| OSDs flapping (up and down repeatedly) | Network problems or heartbeats timing out under load | Check the cluster network first; Ceph logs `wrongly marked me down` |
| `OSD_NEARFULL`, then writes stop | One OSD much fuller than the rest | `ceph osd df`, let the balancer work, add capacity; raising ratios only buys hours |
| Recovery stuck in `backfill_toofull` | Not enough free space to re-create copies | Add capacity or delete data; plan below 70% raw usage |
| `PG_DAMAGED` / `inconsistent` | A scrub found differing copies | Find the bad disk first, then `ceph pg repair` |
| `MON_DOWN`, `ceph` commands time out | Quorum lost or a MON unreachable | Fix the MON hosts or network; with 2 of 3 up the cluster keeps working |

## Design rules that prevent most problems

- **At least as many failure domains as copies**: three hosts for `size 3`, six for k=4, m=2 with a host failure domain, plus spare capacity to recover from losing one.
- **Odd number of MONs** (3 or 5) on separate hosts and power.
- **Network**: fast (25 GbE or more for production), redundant, and ideally a separate cluster network for replication and recovery traffic. Network trouble shows up as slow ops and flapping OSDs ([MTU](/knowledge/networking-fundamentals/#mtu-small-requests-work-big-ones-hang)).
- **Disks**: present drives directly (HBA or JBOD, no RAID controller); with HDDs, put BlueStore's DB/WAL on SSD or NVMe. Avoid mixing very different disk sizes in one CRUSH tree.
- **Memory**: each OSD targets 4 GiB by default (`osd_memory_target` = 4294967296); size hosts for the number of OSDs plus headroom.
- **Monitoring**: enable the MGR Prometheus module (`ceph mgr module enable prometheus`; metrics on port 9283 per the documentation, not testable in the demo container) and alert on health status, nearfull OSDs, down OSDs, slow ops and inactive PGs ([Prometheus](/knowledge/prometheus-grafana-loki/)).

## Going further

- **Rook** to run Ceph on Kubernetes, and Ceph CSI for consuming it from pods.
- **Multi-site**: RGW multisite replication and RBD mirroring for disaster recovery between clusters ([backup and DR](/knowledge/backup-disaster-recovery/)).
- **Performance tuning**: CRUSH device classes (separate SSD and HDD pools), BlueStore settings, and benchmarking with `rados bench` and fio's RBD engine.
- **Crimson**, the next-generation OSD, and NVMe-oF gateways for exposing RBD as NVMe over the network.
- The Ceph documentation's "Troubleshooting PGs" and "Health checks" pages, which explain every health code.
