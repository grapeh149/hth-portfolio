---
title: "PostgreSQL cho vận hành: connection, lock, query chậm, vacuum, backup và RDS"
summary: Những gì cần nắm để giữ PostgreSQL khoẻ trên production. Bên trong nó hoạt động thế nào, hết connection, tìm thứ đang chậm hoặc bị chặn, đổi schema an toàn, vacuum và transaction ID wraparound, backup restore được, replication, và những điểm khác trên Amazon RDS.
---

Dành cho người vận hành PostgreSQL trên production, tự quản lý hoặc trên Amazon RDS; bài giả định bạn viết được SQL cơ bản. Mọi câu truy vấn, thay đổi schema và lệnh backup bên dưới đã được chạy trên PostgreSQL 18.7, kể cả các tình huống lock, idle in transaction và replication slot; các câu truy vấn dùng được trên PostgreSQL 13 trở lên. Truy vấn `pg_stat_activity` cần role thấy được session của người khác: superuser, `rds_superuser` trên RDS, hoặc role được cấp `pg_monitor`. Giá trị mặc định và giới hạn được đối chiếu với tài liệu PostgreSQL 18 và Amazon RDS vào tháng 11/2026.

## PostgreSQL hoạt động thế nào, ở những phần liên quan tới vận hành

- **Mỗi connection một tiến trình.** Mỗi kết nối từ client có một backend process riêng. Connection không miễn phí: mỗi cái tốn bộ nhớ và CPU suốt thời gian tồn tại, kể cả khi rảnh.
- **Bộ nhớ**: `shared_buffers` là page cache riêng của PostgreSQL, dùng chung cho mọi tiến trình; page cache của hệ điều hành đứng phía sau. `work_mem` tính theo từng thao tác chứ không theo connection: một query có thể chạy vài phép sort và hash join, mỗi phép được dùng tới `work_mem` (phép hash được tới `hash_mem_multiplier` lần con số đó).
- **Write-ahead log (WAL)**: mọi thay đổi được ghi vào WAL trước, rồi mới ghi xuống file dữ liệu ở checkpoint. Khôi phục sau crash, replication và point-in-time recovery đều dựa trên WAL.
- **MVCC**: `UPDATE` ghi ra một phiên bản mới của dòng và để lại bản cũ; `DELETE` chỉ đánh dấu. Mỗi câu lệnh (hoặc, ở mức `REPEATABLE READ`, mỗi transaction) đọc từ một **snapshot**: các phiên bản dòng đã commit vào lúc nó bắt đầu. Người đọc không chặn người ghi và ngược lại. Cái giá là các phiên bản dòng chết (dead tuple) mà **VACUUM** phải dọn sau.
- **Lock**: đọc ghi thông thường chỉ lấy lock nhẹ, hiếm khi xung đột. Phần lớn thay đổi schema cần lock `ACCESS EXCLUSIVE` trên bảng, xung đột với mọi thứ, kể cả `SELECT` đơn giản.

## Connection

`max_connections` mặc định là 100 trên server tự quản lý. Trên RDS, mặc định là `LEAST({DBInstanceClassMemory/9531392}, 5000)`, tức tăng theo kích thước instance. Chạm giới hạn thì client mới nhận lỗi `FATAL: sorry, too many clients already`.

```sql
-- Bao nhiêu connection, đang ở trạng thái nào
SELECT state, count(*)
FROM pg_stat_activity
WHERE backend_type = 'client backend'
GROUP BY state
ORDER BY count(*) DESC;

-- Đã dùng so với giới hạn
SELECT count(*) AS used, current_setting('max_connections')::int AS max
FROM pg_stat_activity
WHERE backend_type = 'client backend';
```

- `active` là đang chạy query; `idle` là đang kết nối nhưng không làm gì (bình thường với connection pool); **`idle in transaction`** là đã mở transaction rồi không làm gì. Trạng thái cuối mới nguy hiểm: nó giữ lock và chặn VACUUM dọn các dòng mới hơn snapshot của nó.
- **Tính kích thước pool từ phía database.** Tổng connection = số instance ứng dụng × kích thước pool mỗi instance (+ worker, cron job, migration). Mười pod, mỗi pod pool 20 là đã 200. Giữ tổng thấp hơn hẳn `max_connections`, và nhớ rằng autoscaling nhân con số này lên.
- **Đặt pooler phía trước** có ích khi có nhiều client, mỗi client chỉ cần ít connection bận. **PgBouncer** ở chế độ transaction cho hàng nghìn client dùng chung vài chục connection tới server. Ở chế độ này, trạng thái session không còn giữa các transaction: `SET`, advisory lock cấp session và `LISTEN` không chạy như mong đợi, còn named prepared statement cần PgBouncer 1.21 trở lên và đặt `max_prepared_statements`. Trên AWS, **RDS Proxy** làm việc pooling và còn giữ connection của client trong lúc failover.
- Tăng `max_connections` hiếm khi là cách sửa. Nhiều connection hơn nghĩa là nhiều tiến trình tranh CPU và bộ nhớ hơn; throughput thường giảm khi vượt vài lần số nhân CPU.

## Đang chạy gì, chờ gì, kẹt ở đâu

```sql
-- Mọi thứ không idle, transaction cũ nhất lên đầu
SELECT pid, usename, state, now() - xact_start AS xact_age, now() - query_start AS query_age,
       wait_event_type, wait_event, left(query, 60) AS query
FROM pg_stat_activity
WHERE backend_type = 'client backend' AND state <> 'idle' AND pid <> pg_backend_pid()
ORDER BY xact_start NULLS LAST;

-- Ai đang bị chặn, và bởi những PID nào
SELECT pid, pg_blocking_pids(pid) AS blocked_by, wait_event_type, now() - query_start AS waiting,
       left(query, 60) AS query
FROM pg_stat_activity
WHERE cardinality(pg_blocking_pids(pid)) > 0;
```

`wait_event_type` cho biết session đang chờ gì: `Lock` (session khác giữ lock mà nó cần), `LWLock` (tranh chấp nội bộ), `IO` (ổ đĩa), `Client` (chờ ứng dụng gửi hoặc đọc dữ liệu), `Activity` (tiến trình nền đang rảnh). Giá trị rỗng nghĩa là đang dùng CPU.

Dừng một session:

```sql
SELECT pg_cancel_backend(12345);     -- huỷ query đang chạy, giữ connection
SELECT pg_terminate_backend(12345);  -- đóng connection; transaction đang mở bị rollback

-- Đóng các session ngồi idle trong transaction quá 10 phút
SELECT pid, pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE state = 'idle in transaction' AND now() - state_change > interval '10 minutes';
```

Tốt hơn việc kill session bằng tay là đặt giới hạn theo role, để lỗi của một ứng dụng không giữ cả database làm con tin:

```sql
ALTER ROLE app SET statement_timeout = '30s';
ALTER ROLE app SET idle_in_transaction_session_timeout = '60s';
```

Giới hạn áp cho các session mới của role đó. Tránh đặt `statement_timeout` toàn cục trong cấu hình server: nó sẽ cắt luôn migration, backup và các job bảo trì. PostgreSQL 17 thêm `transaction_timeout` để giới hạn cả transaction.

## Đổi schema mà không gây sự cố

Sự cố kinh điển: `ALTER TABLE` cần lock `ACCESS EXCLUSIVE` và phải xếp hàng sau một query chạy lâu. Trong lúc nó chờ, **mọi query mới trên bảng đó phải xếp hàng sau ALTER**, kể cả `SELECT` đơn giản. Một migration lẽ ra mất một mili giây làm sập cả ứng dụng.

```plaintext
          thời gian ────────────────────►
A báo cáo ██████████████████████████      giữ ACCESS SHARE
B ALTER       ······················██    cần ACCESS EXCL.
C SELECT         ·····················██  chờ sau B
D SELECT            ··················██  chờ sau B

          █ đang chạy   · chờ trong hàng đợi lock
```

Có `lock_timeout`, B bỏ cuộc sau vài giây, C và D chạy ngay, và migration được thử lại sau:

```sql
-- Bỏ cuộc nhanh thay vì chặn mọi người, rồi thử lại sau
SET lock_timeout = '3s';
ALTER TABLE orders ADD COLUMN status text NOT NULL DEFAULT 'new';
```

- **Thêm cột với default là hằng số** đã tức thời từ PostgreSQL 11: giá trị default nằm trong catalog, bảng không bị ghi lại. Default thay đổi theo lần gọi như `clock_timestamp()` vẫn ghi lại toàn bộ bảng.
- **Index**: `CREATE INDEX` thường chặn ghi vào bảng suốt thời gian build. Hãy dùng `CREATE INDEX CONCURRENTLY`. Nó lâu hơn, không chạy được trong transaction block, và nếu thất bại sẽ để lại một index `INVALID` phải tự xoá:

```sql
CREATE INDEX CONCURRENTLY idx_orders_customer ON orders (customer_id);

-- Index còn sót lại từ các lần build concurrently thất bại
SELECT indexrelid::regclass AS invalid_index FROM pg_index WHERE NOT indisvalid;
DROP INDEX CONCURRENTLY IF EXISTS idx_orders_customer;
```

- **Constraint trên bảng lớn**: thêm với `NOT VALID` (tức thời, áp cho dòng mới), rồi validate riêng. Bước validate quét cả bảng nhưng chỉ lấy loại lock vẫn cho đọc và ghi tiếp tục:

```sql
ALTER TABLE orders ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers (id) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;
```

- Đổi kiểu dữ liệu của cột thường ghi lại cả bảng dưới lock độc quyền. Với bảng lớn, thêm cột mới, backfill theo từng đợt, rồi chuyển sang dùng cột mới.

## Tìm query chậm

### pg_stat_statements

Extension này ghi lại mọi dạng query cùng số lần gọi và thời gian, cho biết thời gian của database thực sự đi đâu. Cần có `pg_stat_statements` trong `shared_preload_libraries` (tham số static: phải restart; trên RDS, kiểm trong parameter group), rồi chạy `CREATE EXTENSION pg_stat_statements;` một lần cho mỗi database.

```sql
-- Các query tốn nhiều thời gian nhất tính tổng
SELECT calls, round(total_exec_time) AS total_ms, round(mean_exec_time::numeric, 1) AS mean_ms, rows,
       left(query, 60) AS query
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 10;
```

Sắp theo `total_exec_time` để tìm thứ tốn kém nhất tổng thể: thường là một query 5 ms bị gọi một triệu lần, chứ không phải cái báo cáo 10 giây. Sắp theo `mean_exec_time` để tìm thứ người dùng cảm thấy chậm. `SELECT pg_stat_statements_reset();` bắt đầu một đợt đo mới.

Muốn bắt statement chậm trong log ngay khi xảy ra, đặt `log_min_duration_statement` (ví dụ `500ms`) trong `postgresql.conf` hoặc parameter group của RDS. Đây là tham số dynamic; trên server tự quản lý, `SELECT pg_reload_conf();` sẽ áp dụng nó.

### Đọc EXPLAIN

```sql
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM orders WHERE customer_id = 42;

-- ANALYZE thực sự chạy câu lệnh: bọc lệnh ghi trong transaction rồi rollback
BEGIN;
EXPLAIN (ANALYZE, BUFFERS) UPDATE orders SET total = total * 1.1 WHERE customer_id = 42;
ROLLBACK;
```

Cần để ý:

- **`Seq Scan` trên bảng lớn với điều kiện lọc chọn lọc** ("Rows Removed by Filter" lên tới hàng trăm nghìn): thiếu index.
- **Số dòng ước tính khác xa số dòng thật** (`rows=10` khi lập kế hoạch, `rows=500000` thực tế): thống kê cũ hoặc không đủ, nên planner chọn kế hoạch tồi. Chạy `ANALYZE tên_bảng;`, hoặc tăng statistics target cho các cột phân bố lệch.
- **`Sort Method: external merge  Disk: …`**: phép sort tràn xuống đĩa vì không vừa `work_mem`.
- **`Nested Loop` có `loops=` rất lớn** ở phía trong: lẽ ra nên là hash join, thường do ước tính số dòng sai.
- **`Buffers: shared read=`** là số trang đọc từ ngoài cache của PostgreSQL (cache hệ điều hành hoặc ổ đĩa); `shared hit=` là lấy từ `shared_buffers`.

### Index

- Index B-tree trên `(a, b)` phục vụ điều kiện trên `a`, trên cả `a` và `b`, nhưng không phục vụ `b` một mình. Đặt các cột so sánh bằng lên trước, cột so sánh theo khoảng ở cuối.
- PostgreSQL không tự tạo index cho cột foreign key. Không có index, xoá một dòng ở bảng cha sẽ quét cả bảng con.
- Mỗi index làm chậm thao tác ghi và tốn chỗ. Tìm những index không ai dùng:

```sql
SELECT relname AS table, indexrelname AS index, idx_scan, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes
ORDER BY idx_scan, pg_relation_size(indexrelid) DESC
LIMIT 10;
```

Thống kê tính riêng cho từng server: trước khi xoá index có `idx_scan = 0`, kiểm cả các read replica, và nhớ rằng index đứng sau primary key và unique constraint vẫn đang bảo vệ ràng buộc dù không query nào dùng.

## VACUUM, bloat và transaction ID wraparound

Autovacuum dọn dead tuple, cập nhật thống kê cho planner, và "freeze" các dòng cũ. Đây không phải việc bảo trì tuỳ chọn để tắt đi.

```sql
-- Các bảng nhiều dead tuple nhất, và lần autovacuum gần nhất
SELECT relname, pg_size_pretty(pg_total_relation_size(relid)) AS total_size,
       n_live_tup, n_dead_tup, last_autovacuum, last_autoanalyze
FROM pg_stat_user_tables
ORDER BY n_dead_tup DESC
LIMIT 10;
```

**Khi vacuum chạy không kịp.** Mặc định autovacuum bắt đầu trên một bảng khi khoảng 20% số dòng đã chết (`autovacuum_vacuum_scale_factor = 0.2`). Bảng 100 triệu dòng thì phải có 20 triệu dead tuple mới có gì xảy ra (PostgreSQL 18 chặn trần ngưỡng này bằng `autovacuum_vacuum_max_threshold`, mặc định 100 triệu). Hạ nó xuống cho các bảng lớn và bận:

```sql
ALTER TABLE events SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.01);
```

**Khi vacuum có chạy nhưng không dọn được gì.** VACUUM chỉ xoá được phiên bản dòng mà không transaction nào đang mở còn có thể thấy. Một snapshot cũ chặn việc dọn dẹp của cả database. Thủ phạm hay gặp: session kẹt ở `idle in transaction`, báo cáo dài hoặc `pg_dump` chạy trên primary, replication slot không ai đọc, và `hot_standby_feedback` từ replica đang chạy query dài.

```sql
-- Các session đang giữ snapshot cũ nhất
SELECT pid, state, now() - xact_start AS xact_age, backend_xmin, left(query, 60) AS query
FROM pg_stat_activity
WHERE backend_xmin IS NOT NULL AND pid <> pg_backend_pid()
ORDER BY age(backend_xmin) DESC
LIMIT 5;
```

**Bloat**: chỗ trống mà VACUUM giải phóng được dùng lại cho dòng mới nhưng hiếm khi trả lại cho hệ điều hành. `VACUUM FULL` thu nhỏ bảng nhưng ghi lại toàn bộ dưới lock `ACCESS EXCLUSIVE` suốt thời gian chạy. Extension `pg_repack` làm việc tương tự mà không khoá bảng, và có trên RDS.

**Transaction ID wraparound.** Transaction ID là bộ đếm 32 bit. Để các dòng cũ vẫn được nhìn thấy, VACUUM phải "freeze" chúng trước khi bộ đếm vượt lên khoảng 2 tỉ transaction. Autovacuum buộc chạy vacuum chống wraparound khi tuổi của một bảng vượt `autovacuum_freeze_max_age` (mặc định 200 triệu). Nếu có thứ cứ chặn nó, PostgreSQL bắt đầu cảnh báo, và khi chỉ còn dưới ba triệu transaction ID, nó **từ chối mọi thao tác ghi** với lỗi `database is not accepting commands that assign new transaction IDs to avoid wraparound data loss`.

```sql
SELECT datname, age(datfrozenxid) AS xid_age FROM pg_database ORDER BY xid_age DESC;
```

Hãy cảnh báo từ rất sớm, ví dụ khi `xid_age` vượt 1 tỉ (trên RDS là metric CloudWatch `MaximumUsedTransactionIDs`), rồi đi tìm thứ đang chặn vacuum.

**Replication slot không ai đọc** giữ lại mọi file WAL kể từ vị trí của slot, cho tới khi đầy ổ đĩa:

```sql
SELECT slot_name, slot_type, active, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained_wal
FROM pg_replication_slots;
```

Slot không active mà `retained_wal` cứ tăng (replica đã bỏ đi, công cụ CDC đã tắt) nên được xoá bằng `SELECT pg_drop_replication_slot('slot_name');`. Trên RDS, theo dõi `TransactionLogsDiskUsage` và `OldestReplicationSlotLag`.

## Backup restore được

| | Logical (`pg_dump`) | Physical + WAL (PITR) |
|---|---|---|
| Sao chép gì | Định nghĩa SQL và dữ liệu của một database | File dữ liệu của cả cluster, cộng dòng WAL |
| Restore vào | Bản PostgreSQL bằng hoặc mới hơn, máy nào cũng được | Cùng major version |
| Thời điểm khôi phục | Chỉ đúng lúc dump | Bất kỳ lúc nào trong khoảng lưu giữ |
| Tốc độ với database lớn | Dump chậm, restore còn chậm hơn (phải build lại index) | Nhanh |
| Công cụ thường dùng | `pg_dump`, `pg_restore` | pgBackRest, WAL-G, Barman; automated backup của RDS |

```bash
pg_dump -Fc -d app -f app.dump                 # định dạng custom: có nén, restore chọn lọc được
pg_restore -l app.dump | head                  # xem bên trong có gì
createdb app_restore
pg_restore -d app_restore -j 4 --no-owner app.dump   # restore với 4 job song song
pg_dumpall --globals-only > globals.sql        # role và tablespace, thứ mà pg_dump không chứa
```

- `pg_dump` lấy một snapshot nhất quán và không chặn session khác, nhưng trên primary bận rộn, transaction dài của nó giữ chân vacuum. Dump lớn thì chạy trên replica nếu có thể.
- Truyền thông tin kết nối bằng `PGHOST`, `PGUSER`, `PGDATABASE` và file `~/.pgpass` (quyền `600`), không đặt mật khẩu trên dòng lệnh.
- **Backup chưa từng restore thử chỉ là hy vọng, chưa phải backup.** Định kỳ restore vào một instance nháp, kiểm số dòng, và đo thời gian: đó mới là thời gian khôi phục thật của bạn.
- Trên RDS, automated backup giữ snapshot và transaction log từ 1 tới 35 ngày. Point-in-time restore luôn **tạo instance mới với endpoint mới**; phải trỏ ứng dụng sang đó, hoặc đổi tên instance cũ để nhường tên.

## Replication và high availability

- **Streaming replication** gửi WAL từ primary sang các replica chỉ đọc. Mặc định là bất đồng bộ, nên replica có thể chậm hơn, và đọc từ replica có thể thấy dữ liệu hơi cũ.

```sql
-- Trên primary: mỗi replica đang kết nối một dòng
SELECT client_addr, state, write_lag, flush_lag, replay_lag FROM pg_stat_replication;

-- Trên replica: thời gian từ transaction cuối được replay (cũng tăng khi primary không có ghi)
SELECT now() - pg_last_xact_replay_timestamp() AS replay_delay;
```

- **RDS Multi-AZ (DB instance)** giữ một standby đồng bộ ở AZ khác. Standby không phục vụ đọc; nó chỉ để failover, thường mất 60 tới 120 giây. Sau đó tên DNS của endpoint trỏ sang primary mới, nên ứng dụng phải kết nối lại, và cache DNS phải ngắn: AWS khuyên đặt DNS TTL của JVM không quá 60 giây.
- **Read replica của RDS** là bất đồng bộ và đọc được. Chúng giúp mở rộng việc đọc, không giúp tính sẵn sàng. Lựa chọn **Multi-AZ DB cluster** có hai standby đọc được và failover nhanh hơn.
- HA tự quản lý thường dùng Patroni với etcd hoặc Consul để bầu leader và failover.

## Những điểm khác trên RDS

- **Không có superuser thật.** User master có `rds_superuser`; một số thao tác (truy cập file, một số extension) không được phép. Danh sách extension được phép tuỳ theo phiên bản engine.
- **Parameter group** thay cho `postgresql.conf`. Tham số dynamic áp dụng ngay; tham số static (`shared_preload_libraries`, `shared_buffers`, `max_connections`) hiện `pending-reboot` cho tới khi reboot. Giá trị quá cao so với bộ nhớ của instance có thể khiến nó không khởi động được.
- **Storage**: volume gp3 cho PostgreSQL có baseline 3.000 IOPS và 125 MiB/s khi dưới 400 GiB, và 12.000 IOPS và 500 MiB/s từ 400 GiB trở lên. Volume gp2 cũ chạy bằng burst credit; khi `BurstBalance` về 0, I/O tụt về baseline và độ trễ tăng vọt. Bật storage autoscaling để ổ đầy không làm dừng database.
- **Metric nên đặt cảnh báo** (CloudWatch): `CPUUtilization`, `FreeableMemory`, `FreeStorageSpace`, `DatabaseConnections`, `ReadLatency`/`WriteLatency`, `DiskQueueDepth`, `ReplicaLag`, `MaximumUsedTransactionIDs`, `TransactionLogsDiskUsage`, và `BurstBalance` với gp2.
- **CloudWatch Database Insights** (trước đây là Performance Insights) cho xem tải của database chia theo wait event và theo câu SQL. Đây thường là cách nhanh nhất để trả lời "lúc 14:05 database đang làm gì?".
- Trong Grafana, data source CloudWatch lấy được các metric của RDS, còn `postgres_exporter` bổ sung những thứ chỉ database mới biết: dead tuple theo bảng, độ trễ của replication slot, tuổi transaction ID.

## Điểm xuất phát cho cấu hình (tự quản lý)

| Tham số | Điểm xuất phát | Vì sao |
|---|---|---|
| `shared_buffers` | Khoảng 25% RAM trên server chuyên dụng | Cache riêng của PostgreSQL; cache hệ điều hành lo phần còn lại |
| `effective_cache_size` | Khoảng 50–75% RAM | Chỉ là gợi ý cho planner về tổng cache; không cấp phát gì |
| `work_mem` | 16–64 MB, tăng riêng theo role hoặc session cho báo cáo | Bị nhân với số thao tác × số connection, nên cẩn thận khi đặt toàn cục |
| `maintenance_work_mem` | 512 MB tới 2 GB | VACUUM và build index nhanh hơn |
| `random_page_cost` | Thường hạ xuống khoảng 1.1 trên SSD | Mặc định 4.0 giả định đĩa quay và làm planner ngại dùng index |

Mỗi lần đổi một tham số, rồi so `pg_stat_statements` trước và sau.

## Triệu chứng và chỗ cần xem

| Triệu chứng | Nguyên nhân thường gặp | Mục |
|---|---|---|
| `FATAL: sorry, too many clients already` | Số instance × kích thước pool vượt `max_connections`, hoặc ứng dụng rò connection | [Connection](#connection) |
| Mọi query trên một bảng treo ngay sau khi deploy | `ALTER TABLE` của migration đang chờ sau một query chạy lâu | [Đổi schema](#đổi-schema-mà-không-gây-sự-cố) |
| Database chậm đi dù không deploy gì | Một dạng query chiếm phần lớn `total_exec_time`, thống kê cũ, sort tràn xuống đĩa | [Tìm query chậm](#tìm-query-chậm) |
| Bảng cứ phình ra dù đã xoá dòng | Autovacuum không theo kịp, hoặc một snapshot cũ khiến nó không xoá được dòng | [VACUUM](#vacuum-bloat-và-transaction-id-wraparound) |
| Đĩa đầy WAL | Một replication slot không còn ai đọc | [VACUUM](#vacuum-bloat-và-transaction-id-wraparound) |
| Lệnh ghi báo `database is not accepting commands …` | Cơ chế chống transaction ID wraparound: việc freeze bị chặn quá lâu | [VACUUM](#vacuum-bloat-và-transaction-id-wraparound) |
| Replica trả dữ liệu cũ | Độ trễ của replication bất đồng bộ | [Replication](#replication-và-high-availability) |

## Đi xa hơn

- **Partitioning**: chia partition theo thời gian cho bảng lớn chỉ ghi thêm; xoá một partition cũ là tức thời, xoá hàng triệu dòng thì không.
- **Nâng major version**: `pg_upgrade --link`, logical replication để gần như không downtime, và RDS Blue/Green Deployments.
- **Các loại index khác**: GIN cho `jsonb` và full-text search, BRIN cho bảng rất lớn sắp theo thời gian, partial index và expression index.
- **Quan sát sâu hơn**: `auto_explain` để ghi plan của query chậm vào log, `pg_stat_io` (PostgreSQL 16+), phân tích wait event.
- **Bên trong PostgreSQL**: *PostgreSQL 14 Internals* của Egor Rogov (Postgres Professional phát hành miễn phí) giải thích sâu MVCC, vacuum, buffer và WAL.
