---
title: "Backup and disaster recovery: RPO and RTO, backups attackers can't delete, restic, cloud and Kubernetes, and restores you've actually tested"
summary: How to decide what to back up and how quickly you must recover, the 3-2-1 rule and immutability, snapshots versus backups, file backups with restic (with real output and exit codes), AWS Backup, S3 Object Lock, Kubernetes, monitoring that backups really happen, restore drills, a troubleshooting table, and the four disaster recovery strategies with their trade-offs.
category: reliability
tags: [Backup, Disaster recovery, restic, AWS, Kubernetes]
created: 2026-11-22
---

For anyone responsible for servers, databases or cloud accounts who has to answer "can we get it back, and how fast?"; it assumes basic Linux ([Linux for ops work](/knowledge/linux-server-essentials/)). The restic commands and output come from restic 0.20.0 run in Docker on 2026-11-23, including every exit code listed. AWS facts were checked against the AWS documentation and the "Disaster Recovery of Workloads on AWS" whitepaper in November 2026; nothing was run on a real AWS account. Database backups (dumps, WAL archiving, point-in-time recovery) are in [PostgreSQL for operations](/knowledge/postgresql-operations/#backups-you-can-restore).

## Start from two numbers: RPO and RTO

- **RPO (recovery point objective)**: how much data you can afford to lose, measured in time. A nightly backup means an RPO of up to 24 hours.
- **RTO (recovery time objective)**: how long the service can be down while you restore.

```plaintext
   last backup    something breaks  service restored
 ───────┬───────────────┬───────────────┬──────▶ time
        │◀──── RPO ────▶│◀──── RTO ────▶│
        │ data written  │ downtime:     │
        │ here is lost  │ restore, test │
```

Agree on them per system with the people who own the business side, because they decide everything else:

| System | Typical RPO | Typical RTO | What that implies |
|---|---|---|---|
| Customer database | Minutes | Under an hour | Continuous WAL archiving or point-in-time recovery, a standby or fast restore path |
| File uploads (S3) | Minutes | Hours | Versioning, replication to another region or account |
| Internal wiki | 24 hours | A day | A nightly backup is enough |
| Stateless app servers | Not applicable | Minutes | Nothing to back up: rebuild from code, images and IaC |

## What to back up, and what to rebuild

- **Back up what you can't recreate**: databases, uploaded files, volumes with state, Terraform state, secrets (from your secret manager), DNS zone exports.
- **Rebuild what you can**: servers from Terraform and Ansible, containers from images, configuration from git. Rebuilding is part of the recovery plan, so test it too.
- **List what a restore depends on**: the container registry, the CI system, DNS, the identity provider, the secret store, and the credentials to reach the backups. A backup whose key lived on the server that died doesn't count.

## The 3-2-1 rule, and why immutability matters now

- **3** copies of the data, on **2** different kinds of storage, with **1** copy off-site (another region, another provider).
- The modern version adds **1** copy that is **immutable or offline** and **0** errors in restore tests. Ransomware, and attackers with stolen admin credentials, go for the backups first. If whoever can delete production can also delete the backups, you have one copy, not three.

```plaintext
┌──────────────────────────────┐
│ copy 1: production data      │  servers, RDS, S3, volumes
└──────────────┬───────────────┘
               │ backup job (restic, AWS Backup, Velero)
               ▼
┌──────────────────────────────┐
│ copy 2: backup storage       │  other media, same region:
│ restic repo, backup vault    │  fast everyday restores
└──────────────┬───────────────┘
               │ copy rule or replication
               ▼
┌──────────────────────────────┐
│ copy 3: other account+region │  off-site and immutable:
│ Object Lock or Vault Lock    │  production credentials
└──────────────────────────────┘  can't delete it
```

On AWS, copy 3 is usually a **separate AWS account** that production credentials can't touch, protected by one of:

- **S3 Object Lock** in compliance mode: no user can delete or overwrite a protected object version before its retention date, not even the root user.
- **AWS Backup Vault Lock** in compliance mode: after a grace period of at least 72 hours, nobody can remove the lock, shorten retention or delete recovery points early. During the grace period the lock can still be removed, which is the window to test it.

## Snapshots, replicas and backups are different things

- **A snapshot** in the same system (an EBS snapshot, a ZFS snapshot, an RDS automated backup) is fast and convenient, but it disappears with the account, region or storage system it lives in. Copy it elsewhere for it to count as a backup.
- **A replica** (database replication, S3 replication, RAID mirroring) copies every change within seconds, including corruption and, depending on the setup, deletions. It protects against hardware failure, not against mistakes.
- **Consistency**: a **crash-consistent** copy (an EBS snapshot of a running database) is like pulling the power cord; databases usually recover from it, but use the database's own tools when you need a guarantee.
- **Full, incremental, differential**: modern tools (restic, Borg, AWS Backup) store each backup incrementally and deduplicated, yet every snapshot can be restored on its own.

## File backups with restic

restic encrypts and **deduplicates** (stores each chunk of data once, however many snapshots contain it), and keeps its repository on a local disk, SFTP, S3 or any S3-compatible storage.

```bash
export RESTIC_REPOSITORY=s3:s3.ap-southeast-1.amazonaws.com/mycompany-backups/app-server-1
export RESTIC_PASSWORD_FILE=/etc/restic/password     # mode 600; S3 credentials come from the instance role

restic init
restic backup /srv/app /etc --host app-server-1 --tag daily
restic snapshots
```

`restic init` ends with a warning to take literally: *"Losing your password means that your data is irrecoverably lost."* Store the repository password in your secret manager as well as on the server.

From the test run (2 MB of data, then one small file changed between runs):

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

- The second run stored only the changed data, yet each snapshot restores on its own.
- The **parent snapshot**, which lets restic skip unchanged files without reading them, is found by **host name and paths**. The third run used a new host name, so restic re-read every file; deduplication still stored nothing new, because it works across the whole repository. In containers and CI jobs the host name changes on every run, so always pass `--host`.

Finding and restoring:

```bash
restic diff 752ec280 03fe9b35                       # M /data/app/version.txt
restic find version.txt                             # which snapshots contain a file
restic restore 752ec280 --target /tmp/restore --include /data/app/version.txt
restic restore latest --target /tmp/restore         # everything, into a scratch directory
```

Restore into a scratch directory and copy back what you need; restoring over live data is how one problem becomes two.

Retention and health checks:

```bash
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --dry-run   # what would be removed
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune     # remove and free space
restic check --read-data-subset=10%    # verify the structure and re-read 10% of the data
```

- `forget` applies the policy separately to each group of snapshots with the same host and paths: with `--keep-last 1`, the dry run kept one snapshot **per host**, not one in total.
- Run `check` regularly with `--read-data-subset`, so that over a few runs every part of the repository is read back.
- Schedule backups with a systemd timer rather than cron, so runs and failures land in the journal ([systemd](/knowledge/linux-server-essentials/#services-with-systemd)).

Exit codes, each produced in the test; any non-zero code should alert someone:

| Code | Meaning | Message in the test |
|---|---|---|
| 0 | Success | `snapshot 33f32b07 saved` |
| 1 | Fatal error, nothing done | `unknown flag: --no-such-flag` |
| 3 | Snapshot saved but incomplete: some source files couldn't be read | `Warning: at least one source file could not be read` |
| 10 | Repository doesn't exist | `Fatal: repository does not exist` |
| 11 | Couldn't lock the repository | `repository is already locked by PID 45` |
| 12 | Wrong password | `Fatal: wrong password or no key found` |

## Cloud and Kubernetes

- **AWS Backup** centralizes backup plans (schedule, retention, move to cold storage) for EBS, EC2, RDS, Aurora, EFS, DynamoDB, S3 and more, selected by tags. Add **cross-region and cross-account copy** rules and a vault with Vault Lock for the immutable copy.
- **RDS** keeps automated backups with point-in-time restore inside the retention window; a restore always creates a **new instance with a new endpoint**. Plan how applications will be pointed at it.
- **S3**: turn on **versioning** (an overwrite or delete keeps the previous version), add lifecycle rules so old versions don't grow forever, and **replicate** to another account or region. Replication alone is not a backup: overwrites replicate, and so do delete markers if delete marker replication is on, which is why versioning and Object Lock matter on the destination.
- **Kubernetes**: manifests should already be in git (GitOps), so the cluster can be recreated from it. **Velero** backs up API objects and, through volume snapshots or file-level copies, persistent volumes, and restores them into the same or a new cluster. On self-managed clusters, also snapshot etcd (`etcdctl snapshot save`); managed services like EKS handle etcd for you.
- **Terraform state** lives in a versioned S3 bucket ([setup](/knowledge/terraform-essentials/#a-project-layout)); that versioning is its backup.

## Know that backups actually happened

A backup job that silently stopped three weeks ago is the most common way backups fail.

- **Alert on age, not just on failure**: "the newest successful backup is older than 26 hours" catches jobs that crashed, never started, or were disabled during maintenance and never re-enabled.
- With Prometheus, the backup script writes its last success time to the node_exporter textfile collector, and an alert like `time() - backup_last_success_timestamp_seconds > 26 * 3600` does the rest ([alerting](/knowledge/prometheus-grafana-loki/#alert-rules-tested-before-they-page-anyone)).
- Watch the size too: a backup that suddenly shrinks to a few kilobytes "succeeded" but probably backed up an empty mount.

## Restores you've actually tested

1. **Schedule restore drills** (monthly for critical data): restore into an isolated environment, start the application against it, and check row counts or checksums.
2. **Time it.** How long the drill took, from "start" to "application works", is your real RTO.
3. **Write the runbook during the drill**: the exact commands, where the credentials are, who decides. Nobody writes good runbooks during an outage.
4. **Test restoring a single file or row**, not only the whole system; that's the request you'll get most often.

## When something goes wrong

| Symptom | Likely cause | Fix |
|---|---|---|
| Every restic run says `no parent snapshot found` and takes as long as the first | Host name or paths differ between runs (containers, CI) | Pass `--host` and the same paths every time |
| Exit 11, `repository is already locked` | Another run is still going, or a killed run left a stale lock | Check that no restic process is running anywhere, then `restic unlock` |
| Exit 3, snapshot saved | The backup user can't read some files, or files vanished during the run | Fix permissions or run as a user who can read them; until then the snapshot is incomplete |
| Backup "succeeded" but is tiny | The source mount was empty or the path is wrong | Alert on size as well as age |
| Restored RDS instance works, application still broken | The restore created a new endpoint | Update DNS or the application's configuration |
| Objects deleted in the source bucket are gone in the replica too | Delete marker replication is on, and the replica has no Object Lock | Keep versioning and Object Lock on the destination |
| Restore takes far longer than planned | Data in cold storage (Glacier tiers take hours to retrieve), or bandwidth | Measure it in a drill; keep recent backups in a warm tier |

## Disaster recovery strategies

For losing a whole region or data center, AWS describes four strategies, from cheapest and slowest to most expensive and fastest:

| Strategy | What runs in the recovery region | Typical RPO / RTO | Cost and effort |
|---|---|---|---|
| Backup and restore | Nothing; backups and images are copied there | Hours / hours to a day | Lowest |
| Pilot light | Data is replicated live; compute is defined but switched off | Minutes / tens of minutes | Low to medium |
| Warm standby | A smaller but working copy of the whole system | Seconds to minutes / minutes | Medium to high |
| Multi-site active/active | Full capacity serving traffic in several regions | Near zero / near zero | Highest, and hardest for data consistency |

Whatever the strategy:

- **Infrastructure as code** makes recovery repeatable: the recovery region is built from the same Terraform, not by hand.
- **DNS decides how fast traffic moves**: keep TTLs short on records you'd fail over, or use health-checked failover records.
- **Decide in advance who declares a disaster** and what triggers it; failing over is a business decision as much as a technical one ([incident response](/knowledge/incident-response-postmortem/)).
- **Plan the way back.** Failing back after the original region recovers needs the same care as failing over, including copying back the data written in the meantime.

## Going further

- **Database tooling**: pgBackRest or WAL-G for PostgreSQL point-in-time recovery on your own servers; Litestream for SQLite.
- **Other backup tools**: Kopia and BorgBackup, with deduplication and encryption similar to restic.
- **AWS Elastic Disaster Recovery** for continuous block-level replication of servers into AWS.
- **Game days and chaos engineering**: deliberately break things in a controlled way to see whether recovery works as written.
- **Backups of SaaS data** (GitLab, Google Workspace, Jira): the provider protects against its own failures, not against you deleting a project.
