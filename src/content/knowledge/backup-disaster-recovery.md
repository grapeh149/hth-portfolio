---
title: "Backup and disaster recovery: RPO and RTO, backups attackers can't delete, restic, cloud and Kubernetes, and restores you've actually tested"
summary: How to decide what to back up and how quickly you must recover, the 3-2-1 rule and immutability, snapshots versus backups, file backups with restic (with real output), AWS Backup, S3 Object Lock, Kubernetes, monitoring that backups really happen, restore drills, and the four disaster recovery strategies with their trade-offs.
category: reliability
tags: [Backup, Disaster recovery, restic, AWS, Kubernetes]
created: 2026-11-22
---

The restic commands and their output come from restic 0.20 run in Docker; AWS facts were checked against the AWS documentation and the "Disaster Recovery of Workloads on AWS" whitepaper. Database-specific backups are in [PostgreSQL for operations](/knowledge/postgresql-operations/#backups-you-can-restore).

## Start from two numbers: RPO and RTO

- **RPO (recovery point objective)**: how much data you can afford to lose, measured in time. A nightly backup means an RPO of up to 24 hours: everything since the last backup is gone.
- **RTO (recovery time objective)**: how long the service can be down while you restore.

Agree on them per system with the people who own the business side, because they decide everything else:

| System | Typical RPO | Typical RTO | What that implies |
|---|---|---|---|
| Customer database | Minutes | Under an hour | Continuous WAL archiving or point-in-time recovery, a standby or fast restore path |
| File uploads (S3) | Minutes | Hours | Versioning, replication to another region or account |
| Internal wiki | 24 hours | A day | A nightly backup is enough |
| Stateless app servers | Not applicable | Minutes | Nothing to back up: rebuild from code, images and IaC |

## What to back up, and what to rebuild

- **Back up what you can't recreate**: databases, uploaded files, volumes with state, Terraform state, secrets (from your secret manager), DNS zone exports.
- **Rebuild what you can**: servers from Terraform and Ansible, containers from images, configuration from git. Being able to rebuild is part of the backup plan, so test it too.
- **List the dependencies a restore needs**: the container registry, the CI system, DNS, the identity provider, the secret store, and the credentials to reach the backups themselves. A backup you can't reach during an outage, because the key to it lived on the server that died, doesn't count.

## The 3-2-1 rule, and why immutability matters now

- **3** copies of the data, on **2** different kinds of storage, with **1** copy off-site (another region, another provider).
- The modern addition is **1** copy that is **immutable or offline**, and **0** errors in restore tests. Ransomware, and attackers with stolen admin credentials, go for the backups first. If whoever can delete production can also delete the backups, you have one copy, not three.
- Practical ways to get there on AWS: backups copied to a **separate AWS account** that production credentials can't touch, **S3 Object Lock** in compliance mode (no user can delete or overwrite a protected object version before its retention ends, not even the root user), and **AWS Backup Vault Lock** in compliance mode (once the grace period ends, nobody can remove the lock or delete recovery points early).

## Snapshots, replicas and backups are different things

- **A snapshot** in the same system (an EBS snapshot, a ZFS snapshot, an RDS automated backup) is fast and convenient, but it disappears with the account, region or storage system it lives in. Copy it elsewhere for it to count as a backup.
- **A replica** (database replication, S3 replication, RAID mirroring) copies every change, including deletions and corruption, within seconds. It protects against hardware failure, not against mistakes.
- **Consistency**: a crash-consistent copy (an EBS snapshot of a running database) is like pulling the power cord; databases usually recover from it, but use the database's own tools (dumps, WAL archiving, PITR) when you need a guarantee.
- **Full, incremental, differential**: modern tools (restic, Borg, AWS Backup) store every backup as incremental and deduplicated, yet each snapshot can be restored on its own.

## File backups with restic

restic encrypts and deduplicates, and stores its repository on a local disk, SFTP, S3 or any S3-compatible storage.

```bash
export RESTIC_REPOSITORY=s3:s3.ap-southeast-1.amazonaws.com/mycompany-backups/app-server-1
export RESTIC_PASSWORD_FILE=/etc/restic/password     # mode 600; S3 credentials come from the instance role

restic init
restic backup /srv/app /etc --host app-server-1 --tag daily
restic snapshots
```

`restic init` ends with a warning worth taking literally: *"Losing your password means that your data is irrecoverably lost."* Store the repository password in your secret manager as well as on the server.

From the test runs:

```text
$ restic backup /data --tag daily        # first run
Added to the repository: 1.910 MiB (1.909 MiB stored)
snapshot 03f4cd3f saved
$ restic backup /data --tag daily        # after changing one small file
Added to the repository: 2.191 KiB (1.340 KiB stored)
snapshot 97ec14e6 saved
```

The second backup stored only the changed data, yet both snapshots restore independently. Both runs also said `no parent snapshot found`: restic finds the previous snapshot by **host name and paths**, and each container had a different host name. Always pass `--host` when backing up from containers or CI jobs; with it, the next run reported `using parent snapshot a4f06b0e` and skipped unchanged files.

Finding and restoring:

```bash
restic diff 03f4cd3f 97ec14e6                         # what changed between two snapshots
restic find version.txt                               # which snapshots contain a file
restic restore 03f4cd3f --target /tmp/restore --include /data/app/version.txt
restic restore latest --target /tmp/restore           # everything, into a scratch directory
```

Restore into a scratch directory and copy back what you need; restoring over live data is how one problem becomes two.

Retention and health checks:

```bash
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --dry-run   # what would be removed
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune     # remove and free space
restic check --read-data-subset=10%    # verify structure and re-read 10% of the data
```

- `forget` applies the policy separately to each group of snapshots with the same host and paths.
- Run `check` regularly with `--read-data-subset`, so that over a few runs every part of the repository is read back.
- In scripts, treat exit codes properly: `0` success, `3` the backup couldn't read some source files (the snapshot is incomplete), `10` repository doesn't exist, `11` couldn't lock the repository (another run or a stale lock), `12` wrong password. Any non-zero code should alert someone.
- Schedule it with a systemd timer rather than cron, so runs and failures land in the journal ([systemd](/knowledge/linux-server-essentials/#services-with-systemd)).

## Cloud and Kubernetes

- **AWS Backup** centralizes backup plans (schedule, retention, lifecycle to cold storage) for EBS, EC2, RDS, Aurora, EFS, DynamoDB, S3 and more, selected by tags. Add **cross-region and cross-account copy** rules and a vault with Vault Lock for the immutable copy.
- **RDS** keeps automated backups with point-in-time restore inside the retention window; a restore always creates a **new instance with a new endpoint**. Plan how applications will be pointed at it.
- **S3**: turn on **versioning** (an overwrite or delete keeps the previous version), add lifecycle rules so old versions don't grow forever, and **replicate** to another account or region. Remember that replication alone is not a backup: deletes and overwrites can replicate too, which is why versioning and Object Lock matter on the destination.
- **Kubernetes**: manifests should already be in git (GitOps), so the cluster can be recreated from it. **Velero** backs up API objects and, through volume snapshots or file-level copies, persistent volumes, and restores them into the same or a new cluster. On self-managed clusters, also snapshot etcd (`etcdctl snapshot save`); managed services like EKS handle etcd for you.
- **Terraform state** lives in a versioned S3 bucket ([setup](/knowledge/terraform-essentials/#a-project-layout)); that versioning is its backup.

## Know that backups actually happened

A backup job that silently stopped three weeks ago is the most common way backups fail.

- **Alert on age, not just on failure**: "the newest successful backup is older than 26 hours" catches jobs that crashed, never started, or were disabled during maintenance and never re-enabled.
- With Prometheus, a backup script can write its last success time to the node_exporter textfile collector, and an alert like `time() - backup_last_success_timestamp_seconds > 26 * 3600` does the rest ([alerting](/knowledge/prometheus-grafana-loki/#alert-rules-tested-before-they-page-anyone)).
- Watch the size too: a backup that suddenly shrinks to a few kilobytes "succeeded" but probably backed up an empty mount.

## Restores you've actually tested

- **Schedule restore drills** (monthly for critical data): restore into an isolated environment, start the application against it, check row counts or checksums, and write down how long it took. That number is your real RTO.
- **Write the runbook during the drill**, with the exact commands, where the credentials are, and who decides. Nobody writes good runbooks during an outage.
- **Test restoring a single file or row**, not only the whole system; that's the request you'll get most often.

## Disaster recovery strategies

For losing a whole region or data center, AWS describes four strategies, from cheapest and slowest to most expensive and fastest:

| Strategy | What runs in the recovery region | Typical RPO / RTO | Cost and effort |
|---|---|---|---|
| Backup and restore | Nothing; backups and images are copied there | Hours / hours to a day | Lowest |
| Pilot light | Data is replicated live; compute is defined but switched off | Minutes / tens of minutes | Low to medium |
| Warm standby | A smaller but working copy of the whole system | Seconds to minutes / minutes | Medium to high |
| Multi-site active/active | Full capacity serving traffic in several regions | Near zero / near zero | Highest, and hardest for data consistency |

Whatever the strategy:

- **Infrastructure as code** is what makes recovery repeatable: the recovery region is built from the same Terraform, not by hand.
- **DNS decides how fast traffic moves**: keep TTLs short on records you'd fail over, or use health-checked failover records.
- **Decide in advance who declares a disaster** and what triggers it; failing over is a business decision as much as a technical one.
- **Plan the way back.** Failing back to the original region after it recovers needs the same care as failing over, including copying back the data written in the meantime.

## Going further

- **Database tooling**: pgBackRest or WAL-G for PostgreSQL PITR on your own servers; Litestream for SQLite.
- **Other backup tools**: Kopia and BorgBackup, with similar deduplication and encryption to restic.
- **AWS Elastic Disaster Recovery** for continuous block-level replication of servers into AWS.
- **Game days and chaos engineering**: deliberately break things in a controlled way to see whether recovery works as written.
