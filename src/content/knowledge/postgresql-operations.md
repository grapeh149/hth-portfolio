---
title: "PostgreSQL for operations: connections, locks, slow queries, vacuum, backups and RDS"
summary: What you need to keep PostgreSQL healthy in production. How it works inside, running out of connections, finding what is slow or blocked right now, safe schema changes, vacuum and transaction ID wraparound, backups you can restore, replication, and what is different on Amazon RDS.
category: database
tags: [PostgreSQL, RDS, SQL, Performance, Backup]
created: 2026-11-22
---

For anyone who runs PostgreSQL in production, self-managed or on Amazon RDS; it assumes you can write basic SQL. Every query, schema change and backup command below was run on PostgreSQL 18.7, including the lock, idle-in-transaction and replication-slot scenarios; the queries work on PostgreSQL 13 and newer. Queries on `pg_stat_activity` need a role that can see other sessions: a superuser, `rds_superuser` on RDS, or a role granted `pg_monitor`. Defaults and limits were checked against the PostgreSQL 18 and Amazon RDS documentation in November 2026.

## How PostgreSQL works, in the parts that matter for operations

- **One process per connection.** Every client connection gets its own backend process. Connections are not free: each one costs memory and CPU for its whole life, even when idle.
- **Memory**: `shared_buffers` is PostgreSQL's own page cache, shared by all processes; the operating system's page cache sits behind it. `work_mem` is per operation, not per connection: one query can run several sorts and hash joins, each allowed up to `work_mem` (hash operations up to `hash_mem_multiplier` times that).
- **Write-ahead log (WAL)**: every change is written to the WAL first, then to the data files at a checkpoint. Crash recovery, replication and point-in-time recovery are all built on the WAL.
- **MVCC**: an `UPDATE` writes a new version of the row and leaves the old one behind; a `DELETE` only marks it. Each statement (or, under `REPEATABLE READ`, each transaction) reads from a **snapshot**: the row versions that were committed when it began. Readers never block writers and writers never block readers. The price is dead row versions that **VACUUM** has to clean up later.
- **Locks**: ordinary reads and writes take light locks that rarely conflict. Most schema changes need an `ACCESS EXCLUSIVE` lock on the table, which conflicts with everything, including plain `SELECT`.

## Connections

`max_connections` defaults to 100 on a self-managed server. On RDS the default is `LEAST({DBInstanceClassMemory/9531392}, 5000)`, so it grows with the instance size. When the limit is reached, new clients get `FATAL: sorry, too many clients already`.

```sql
-- How many connections, and in which state
SELECT state, count(*)
FROM pg_stat_activity
WHERE backend_type = 'client backend'
GROUP BY state
ORDER BY count(*) DESC;

-- Used versus the limit
SELECT count(*) AS used, current_setting('max_connections')::int AS max
FROM pg_stat_activity
WHERE backend_type = 'client backend';
```

- `active` is running a query; `idle` is connected and doing nothing (normal for a pool); **`idle in transaction`** has opened a transaction and is doing nothing. That last state is the dangerous one: it holds its locks and stops VACUUM from removing rows newer than its snapshot.
- **Size pools from the database's side.** Total connections = application instances × pool size per instance (+ workers, cron jobs, migrations). Ten pods with a pool of 20 is already 200. Keep the total comfortably below `max_connections`, and remember that autoscaling multiplies it.
- **A pooler in front** helps when many clients each hold few busy connections. **PgBouncer** in transaction mode lets thousands of clients share a few dozen server connections. In that mode, session state doesn't survive between transactions: `SET`, session-level advisory locks and `LISTEN` don't work as expected, and named prepared statements need PgBouncer 1.21 or newer with `max_prepared_statements` set. On AWS, **RDS Proxy** does the pooling and also keeps client connections open during a failover.
- Raising `max_connections` is rarely the fix. More connections mean more processes competing for CPU and memory; throughput usually falls past a few times the number of CPU cores.

## What is running, waiting or stuck right now

```sql
-- Everything that isn't idle, oldest transaction first
SELECT pid, usename, state, now() - xact_start AS xact_age, now() - query_start AS query_age,
       wait_event_type, wait_event, left(query, 60) AS query
FROM pg_stat_activity
WHERE backend_type = 'client backend' AND state <> 'idle' AND pid <> pg_backend_pid()
ORDER BY xact_start NULLS LAST;

-- Who is blocked, and by which PIDs
SELECT pid, pg_blocking_pids(pid) AS blocked_by, wait_event_type, now() - query_start AS waiting,
       left(query, 60) AS query
FROM pg_stat_activity
WHERE cardinality(pg_blocking_pids(pid)) > 0;
```

`wait_event_type` tells you what a session is waiting for: `Lock` (another session holds a lock it needs), `LWLock` (internal contention), `IO` (disk), `Client` (waiting for the application to send or read data), `Activity` (an idle background process). An empty value means it's using CPU.

Stopping a session:

```sql
SELECT pg_cancel_backend(12345);     -- cancel the running query, keep the connection
SELECT pg_terminate_backend(12345);  -- close the connection; its open transaction rolls back

-- Close sessions that have sat idle inside a transaction for more than 10 minutes
SELECT pid, pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE state = 'idle in transaction' AND now() - state_change > interval '10 minutes';
```

Better than killing sessions by hand is setting limits per role, so a bug in one application can't hold the database hostage:

```sql
ALTER ROLE app SET statement_timeout = '30s';
ALTER ROLE app SET idle_in_transaction_session_timeout = '60s';
```

They apply to new sessions of that role. Avoid setting `statement_timeout` globally in the server config: it would also cut off migrations, backups and maintenance jobs. PostgreSQL 17 added `transaction_timeout` for a limit on the whole transaction.

## Schema changes without an outage

The classic incident: `ALTER TABLE` needs an `ACCESS EXCLUSIVE` lock and queues behind a long-running query. While it waits, **every new query on that table queues behind the ALTER**, including simple `SELECT`s. A migration that would take a millisecond takes the application down.

```plaintext
          time ─────────────────────────►
A report  ██████████████████████████      holds ACCESS SHARE
B ALTER       ······················██    wants ACCESS EXCL.
C SELECT         ·····················██  waits behind B
D SELECT            ··················██  waits behind B

          █ running   · waiting in the lock queue
```

With `lock_timeout`, B gives up after a few seconds instead, C and D run at once, and the migration is retried later:

```sql
-- Give up quickly instead of blocking everyone, then retry later
SET lock_timeout = '3s';
ALTER TABLE orders ADD COLUMN status text NOT NULL DEFAULT 'new';
```

- **Adding a column with a constant default** has been instant since PostgreSQL 11: the default is stored in the catalog, and the table isn't rewritten. A volatile default such as `clock_timestamp()` still rewrites the whole table.
- **Indexes**: a plain `CREATE INDEX` blocks writes to the table for the whole build. Use `CREATE INDEX CONCURRENTLY`. It takes longer and can't run inside a transaction block, and if it fails it leaves an `INVALID` index behind that you must drop:

```sql
CREATE INDEX CONCURRENTLY idx_orders_customer ON orders (customer_id);

-- Leftovers from failed concurrent builds
SELECT indexrelid::regclass AS invalid_index FROM pg_index WHERE NOT indisvalid;
DROP INDEX CONCURRENTLY IF EXISTS idx_orders_customer;
```

- **Constraints on big tables**: add them as `NOT VALID` (instant, applies to new rows), then validate separately. Validation scans the table but only takes a lock that lets reads and writes continue:

```sql
ALTER TABLE orders ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers (id) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;
```

- Changing a column's type usually rewrites the table under an exclusive lock. For large tables, add a new column, backfill in batches, and switch over.

## Finding slow queries

### pg_stat_statements

It records every query shape with its call count and timings, which tells you where the database's time actually goes. It needs `pg_stat_statements` in `shared_preload_libraries` (a static setting: restart required; on RDS, check the parameter group) and then, once per database, `CREATE EXTENSION pg_stat_statements;`.

```sql
-- The queries that cost the most time in total
SELECT calls, round(total_exec_time) AS total_ms, round(mean_exec_time::numeric, 1) AS mean_ms, rows,
       left(query, 60) AS query
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 10;
```

Sort by `total_exec_time` to find what costs the most overall: often a 5 ms query called a million times, not the one 10-second report. Sort by `mean_exec_time` to find what users feel as slow. `SELECT pg_stat_statements_reset();` starts a fresh measurement window.

To catch slow statements in the logs as they happen, set `log_min_duration_statement` (for example `500ms`) in `postgresql.conf` or the RDS parameter group. It's a dynamic setting; `SELECT pg_reload_conf();` applies it on a self-managed server.

### Reading EXPLAIN

```sql
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM orders WHERE customer_id = 42;

-- ANALYZE really executes the statement: wrap writes in a transaction you roll back
BEGIN;
EXPLAIN (ANALYZE, BUFFERS) UPDATE orders SET total = total * 1.1 WHERE customer_id = 42;
ROLLBACK;
```

What to look for:

- **`Seq Scan` on a large table with a selective filter** ("Rows Removed by Filter" in the hundreds of thousands): a missing index.
- **Estimated rows far from actual rows** (`rows=10` planned, `rows=500000` actual): stale or insufficient statistics, so the planner picks a bad plan. Run `ANALYZE table_name;`, or raise the statistics target for skewed columns.
- **`Sort Method: external merge  Disk: …`**: the sort spilled to disk because it didn't fit in `work_mem`.
- **A `Nested Loop` with a huge `loops=` count** on the inner side: it should probably be a hash join, often because of a bad row estimate.
- **`Buffers: shared read=`** is pages read from outside PostgreSQL's cache (OS cache or disk); `shared hit=` came from `shared_buffers`.

### Indexes

- A B-tree index on `(a, b)` serves conditions on `a`, and on `a` and `b` together, but not on `b` alone. Put columns compared with equality first and the range column last.
- PostgreSQL doesn't index foreign key columns automatically. Without an index, deleting a parent row scans the whole child table.
- Every index slows down writes and takes space. Find the ones nobody uses:

```sql
SELECT relname AS table, indexrelname AS index, idx_scan, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes
ORDER BY idx_scan, pg_relation_size(indexrelid) DESC
LIMIT 10;
```

Statistics are per server: before dropping an index with `idx_scan = 0`, check the read replicas too, and remember that indexes behind primary keys and unique constraints enforce rules even when no query uses them.

## VACUUM, bloat and transaction ID wraparound

Autovacuum removes dead rows, updates planner statistics, and "freezes" old rows. It is not optional maintenance to turn off.

```sql
-- Tables with the most dead rows, and when autovacuum last ran
SELECT relname, pg_size_pretty(pg_total_relation_size(relid)) AS total_size,
       n_live_tup, n_dead_tup, last_autovacuum, last_autoanalyze
FROM pg_stat_user_tables
ORDER BY n_dead_tup DESC
LIMIT 10;
```

**When vacuum can't keep up.** By default autovacuum starts on a table once about 20% of its rows are dead (`autovacuum_vacuum_scale_factor = 0.2`). For a table with 100 million rows that's 20 million dead rows before anything happens (PostgreSQL 18 caps the threshold with `autovacuum_vacuum_max_threshold`, 100 million by default). Lower it for big, busy tables:

```sql
ALTER TABLE events SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.01);
```

**When vacuum runs but can't remove anything.** VACUUM can only remove row versions that no open transaction could still see. One old snapshot holds back cleanup for the whole database. The usual suspects are a session stuck `idle in transaction`, a long report or `pg_dump` on the primary, a replication slot nobody reads, and `hot_standby_feedback` from a replica running long queries.

```sql
-- Sessions with the oldest snapshots
SELECT pid, state, now() - xact_start AS xact_age, backend_xmin, left(query, 60) AS query
FROM pg_stat_activity
WHERE backend_xmin IS NOT NULL AND pid <> pg_backend_pid()
ORDER BY age(backend_xmin) DESC
LIMIT 5;
```

**Bloat**: dead space VACUUM has freed is reused for new rows but rarely given back to the operating system. `VACUUM FULL` shrinks the table but rewrites it under an `ACCESS EXCLUSIVE` lock for the whole run. The extension `pg_repack` does the same online and is available on RDS.

**Transaction ID wraparound.** Transaction IDs are 32-bit counters. To keep old rows visible, VACUUM has to "freeze" them before the counter gets about 2 billion transactions ahead. Autovacuum forces an anti-wraparound vacuum when a table's age passes `autovacuum_freeze_max_age` (200 million by default). If something keeps blocking it, PostgreSQL starts warning, and when fewer than three million transaction IDs remain it **refuses all writes** with `database is not accepting commands that assign new transaction IDs to avoid wraparound data loss`.

```sql
SELECT datname, age(datfrozenxid) AS xid_age FROM pg_database ORDER BY xid_age DESC;
```

Alert long before the limit, for example when `xid_age` passes 1 billion (on RDS, the CloudWatch metric `MaximumUsedTransactionIDs`), and go looking for whatever is holding vacuum back.

**Replication slots that nobody reads** keep every WAL file since the slot's position, until the disk is full:

```sql
SELECT slot_name, slot_type, active, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained_wal
FROM pg_replication_slots;
```

An inactive slot with growing `retained_wal` (a decommissioned replica, a CDC tool that was turned off) should be dropped with `SELECT pg_drop_replication_slot('slot_name');`. On RDS, watch `TransactionLogsDiskUsage` and `OldestReplicationSlotLag`.

## Backups you can restore

| | Logical (`pg_dump`) | Physical + WAL (PITR) |
|---|---|---|
| What it copies | SQL definitions and data of one database | The whole cluster's data files, plus the WAL stream |
| Restore to | Any PostgreSQL version that's the same or newer, any machine | The same major version |
| Point in time | Only the moment of the dump | Any moment within the retention window |
| Speed for large databases | Slow to dump, slower to restore (indexes are rebuilt) | Fast |
| Typical tools | `pg_dump`, `pg_restore` | pgBackRest, WAL-G, Barman; RDS automated backups |

```bash
pg_dump -Fc -d app -f app.dump                 # custom format: compressed, restorable selectively
pg_restore -l app.dump | head                  # list what's inside
createdb app_restore
pg_restore -d app_restore -j 4 --no-owner app.dump   # restore with 4 parallel jobs
pg_dumpall --globals-only > globals.sql        # roles and tablespaces, which pg_dump doesn't include
```

- `pg_dump` takes a consistent snapshot and doesn't block other sessions, but on a busy primary its long transaction holds back vacuum. Run big dumps against a replica when you can.
- Pass connection details with `PGHOST`, `PGUSER`, `PGDATABASE` and a `~/.pgpass` file (mode `600`), not a password on the command line.
- **A backup you haven't restored is a hope, not a backup.** Restore regularly into a scratch instance, check row counts, and time it: that time is your real recovery time.
- On RDS, automated backups keep snapshots and transaction logs for 1 to 35 days. A point-in-time restore always **creates a new instance with a new endpoint**; the application has to be pointed at it, or the old instance renamed out of the way.

## Replication and high availability

- **Streaming replication** sends WAL from the primary to replicas, which are read-only. Asynchronous by default, so a replica can lag behind, and reads from it can be slightly stale.

```sql
-- On the primary: one row per connected replica
SELECT client_addr, state, write_lag, flush_lag, replay_lag FROM pg_stat_replication;

-- On a replica: time since the last replayed transaction (grows when the primary is idle, too)
SELECT now() - pg_last_xact_replay_timestamp() AS replay_delay;
```

- **RDS Multi-AZ (DB instance)** keeps a synchronous standby in another AZ. The standby can't serve reads; it exists for failover, which typically takes 60 to 120 seconds. The endpoint's DNS name then points at the new primary, so applications must reconnect, and DNS caching must be short: AWS recommends a JVM DNS TTL of at most 60 seconds.
- **RDS read replicas** are asynchronous and readable. They scale reads, not availability. The **Multi-AZ DB cluster** option has two readable standbys and faster failover.
- Self-managed HA is usually Patroni with etcd or Consul, which handles leader election and failover.

## What is different on RDS

- **No real superuser.** The master user has `rds_superuser`; some operations (file access, some extensions) aren't allowed. Allowed extensions are listed per engine version.
- **Parameter groups** replace `postgresql.conf`. Dynamic parameters apply right away; static ones (`shared_preload_libraries`, `shared_buffers`, `max_connections`) show `pending-reboot` until you reboot. Values that are too high for the instance's memory can keep it from starting.
- **Storage**: gp3 volumes for PostgreSQL get a baseline of 3,000 IOPS and 125 MiB/s below 400 GiB, and 12,000 IOPS and 500 MiB/s from 400 GiB up. Older gp2 volumes run on burst credits; when `BurstBalance` hits zero, I/O drops to the baseline and latency jumps. Turn on storage autoscaling so a full disk doesn't stop the database.
- **Metrics worth alerting on** (CloudWatch): `CPUUtilization`, `FreeableMemory`, `FreeStorageSpace`, `DatabaseConnections`, `ReadLatency`/`WriteLatency`, `DiskQueueDepth`, `ReplicaLag`, `MaximumUsedTransactionIDs`, `TransactionLogsDiskUsage`, and `BurstBalance` on gp2.
- **CloudWatch Database Insights** (formerly Performance Insights) shows database load broken down by wait event and by SQL statement. It's usually the fastest way to answer "what was the database doing at 14:05?".
- In Grafana, the CloudWatch data source covers the RDS metrics, and `postgres_exporter` adds what only the database itself knows: per-table dead rows, replication slot lag, transaction ID age.

## Configuration starting points (self-managed)

| Setting | Starting point | Why |
|---|---|---|
| `shared_buffers` | About 25% of RAM on a dedicated server | PostgreSQL's own cache; the OS cache does the rest |
| `effective_cache_size` | About 50–75% of RAM | A hint to the planner about total cache; allocates nothing |
| `work_mem` | 16–64 MB, raised per role or session for reports | Multiplied by operations × connections, so be careful globally |
| `maintenance_work_mem` | 512 MB to 2 GB | Faster VACUUM and index builds |
| `random_page_cost` | Often lowered to around 1.1 on SSDs | The default 4.0 assumes spinning disks and discourages index scans |

Change one setting at a time and compare `pg_stat_statements` before and after.

## Symptoms and where to look

| Symptom | Usual cause | Section |
|---|---|---|
| `FATAL: sorry, too many clients already` | Instances × pool size exceed `max_connections`, or the app leaks connections | [Connections](#connections) |
| Every query on one table hangs right after a deploy | A migration's `ALTER TABLE` waiting behind a long query | [Schema changes](#schema-changes-without-an-outage) |
| The database got slower with no deploy | One query shape dominating `total_exec_time`, stale statistics, sorts spilling to disk | [Finding slow queries](#finding-slow-queries) |
| A table keeps growing although rows are deleted | Autovacuum can't keep up, or an old snapshot stops it removing rows | [VACUUM](#vacuum-bloat-and-transaction-id-wraparound) |
| The disk fills up with WAL | An inactive replication slot | [VACUUM](#vacuum-bloat-and-transaction-id-wraparound) |
| Writes fail with `database is not accepting commands …` | Transaction ID wraparound protection: freezing was blocked for a long time | [VACUUM](#vacuum-bloat-and-transaction-id-wraparound) |
| A replica returns stale data | Asynchronous replication lag | [Replication](#replication-and-high-availability) |

## Going further

- **Partitioning**: declarative partitioning by time for large append-only tables; dropping an old partition is instant, deleting millions of rows isn't.
- **Major version upgrades**: `pg_upgrade --link`, logical replication for near-zero downtime, and RDS Blue/Green Deployments.
- **More index types**: GIN for `jsonb` and full-text search, BRIN for huge time-ordered tables, partial and expression indexes.
- **Observability**: `auto_explain` to log the plans of slow queries, `pg_stat_io` (PostgreSQL 16+), wait event analysis.
- **Internals**: *PostgreSQL 14 Internals* by Egor Rogov (free from Postgres Professional) explains MVCC, vacuum, buffers and WAL in depth.
