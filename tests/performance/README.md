# Local financial report workload

Requires Node 24, existing healthy local services and runner runtime.env. Only
its validated loopback ustadesk_test database is accepted. This script creates
additive test_run_* schemas and synthetic tenants/journals, without dropping or
resetting schemas/data. No external APIs, real customer data or publication.

Before changing the report implementation, capture the active source baseline:

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node --expose-gc \
  tests/performance/financial-report.js .codex-progress/tmp/financial-benchmark before
```

After changing it, rerun against the **same private fixture**:

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node --expose-gc \
  tests/performance/financial-report.js .codex-progress/tmp/financial-benchmark after
```

The phase labels do not automatically check out old code. For REMEDIATION_07 the
`before` source was b27a136 (prior implementation); both phases used the same
schema/actors and 0/100/1000-order data, 15 measured reads plus warmup per case.
Run after while synthetic sessions remain valid; expired auth is an error, never
a bypass. Use a new evidence directory for another baseline: the script refuses
to overwrite its original private fixture.

Every response must match exact per-order financialTotals before timing is saved.
A real Prisma query extension measures returned history/aggregate rows and bytes,
not a mock DB; native query events count SQL including authentication/transaction
statements. SQL payload byte counts exclude auth and wire protocol overhead.
The after phase also runs read-only EXPLAIN (ANALYZE, BUFFERS) on that dedicated
DB. No production performance promise or flaky CI timing threshold. Latency and
heap delta depend on cache/GC/other processes; heap delta is not retained/peak
allocation. Raw plans, query parameters, tokens and fixtures stay inside ignored
workspace evidence; only redacted numerical summaries belong in public reports.

## Stock reconciliation

Use `tests/performance/stock-reconciliation.js` with the same evidence-directory
and before/after arguments. For REMEDIATION_08 the baseline source was 7523eba.

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node --expose-gc \
  tests/performance/stock-reconciliation.js .codex-progress/tmp/stock-benchmark before
# Make the implementation change; the next run reuses the original fixture.
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node --expose-gc \
  tests/performance/stock-reconciliation.js .codex-progress/tmp/stock-benchmark after
```

Cases: no items, one empty item, one item with 100/1000 historical cycles, and
page 2/size 5 from 25 items. Each cycle has a receipt, negative adjustment,
consumed/released reservations, their real operations; a final active reservation
is also present. Expected ledgers are exact from those synthetic entries.
A real Prisma extension counts returned page plus aggregate bytes (excluding
auth/wire overhead), and EXPLAIN ANALYZE reads only the dedicated test DB.
Before/after phase labels do not switch source revisions. Data is additive;
private fixture/session/query logs remain ignored. No stock data is cleared.

## Socket dispatcher

`socket-dispatcher.js` measures idle real Socket.IO clients (1, 5, 129 distinct
employees), using the default 1000ms poll, 2s warmup and a 5s measured window.
Both phases reuse the same synthetic schema/principals. Handshake SQL is excluded;
the after phase saves read-only EXPLAIN ANALYZE of notification/intake reads.

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/socket-dispatcher.js \
  .codex-progress/tmp/socket-benchmark before
# Change implementation, then reuse the fixture while its synthetic JWTs are valid.
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/socket-dispatcher.js \
  .codex-progress/tmp/socket-benchmark after
```

An optional fourth argument selects an existing implementation module inside the
repository for a baseline; phase labels never switch Git revisions. REMEDIATION_09
used HEAD 404a9b7's socket source preserved in ignored evidence with its existing
auth import resolved to the same project service. No checkout/history mutation.
Only numerical summaries are publishable; private fixtures include synthetic
access tokens and must stay ignored. SQL count is an idle workload measurement;
empty-data query plans do not certify populated-tenant delivery throughput.

## Notification worker

`notification-worker.js` measures complete inbox backlogs of 1/25/100 committed
events on real PostgreSQL. Each case has its own isolated schema so its global
worker cannot consume another suite's jobs. Before/after reuse the same schemas,
recipients and settings, appending equivalent fresh immutable events instead of
resetting terminal records or deleting history. Channels are off in this inbox
workload; real Mailpit/channel fairness is covered by integration tests.

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/notification-worker.js \
  .codex-progress/tmp/worker-benchmark before
# Make the implementation change; reuse the fixture for the second phase.
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/notification-worker.js \
  .codex-progress/tmp/worker-benchmark after
```

An optional fourth argument selects an existing baseline module within the
repository; phase labels never change Git revisions. The benchmark checks real
committed receipts/attempts. p95 observes terminal writes inside their transaction,
while drain time waits for committed receipts; neither is external-delivery SLA.
SQL counts exclude independent observer queries. Claim EXPLAIN is plan-only,
because ANALYZE would execute the locking SELECT. Runtime/private fixture values
remain ignored. REMEDIATION_10 compares baseline 8b7e58e with adaptive scheduling.

## Scheduled low-stock enqueue

`scheduled-stock.js` measures 0/100/1000/3000 qualifying items and two active
administrators, in isolated schemas with real PostgreSQL. A repeated scan tests
daily dedup. Both phases reuse inventory/recipients; after uses the next UTC day
so equivalent events can be appended without resetting/deleting outbox history.

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/scheduled-stock.js \
  .codex-progress/tmp/scheduled-benchmark before
# Change implementation, then reuse the fixture for the second phase.
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/scheduled-stock.js \
  .codex-progress/tmp/scheduled-benchmark after
```

Optional fourth argument selects a preserved baseline module inside the repo;
phase never checks out a Git revision. Counts include producer SQL/transaction
statements, exclude independent verification queries. Client-side query observers
measure the interval from lock SELECT completion to COMMIT/ROLLBACK; these are
approximate observed lock intervals, not server-only measurements. Timeout errors
and rollback are recorded honestly. Read-only EXPLAIN ANALYZE executes only the
candidate SELECT, never INSERT, against the dedicated synthetic DB. Inventory
object counts reflect actual Prisma results, not a mocked return or wire-byte
estimate. Full raw plans/errors/fixture URLs stay ignored; only numerical summaries
are public. REMEDIATION_11 baseline: b66d8ef.

## Scheduled deadline enqueue

`scheduled-deadlines.js` measures0/100/500/1000 due orders with owner/admin/assigned
technician recipients. Same isolated schemas/orders/recipients in both phases;
after advances only the synthetic deadline by1ms, preserving immutable history.
Repeat uses the same deadline and verifies dedup. Transaction failures retain
previous committed counts, never report partial uncommitted inserts as success.

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/scheduled-deadlines.js \
  .codex-progress/tmp/deadline-benchmark before
# Change implementation, then reuse the original fixture.
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/scheduled-deadlines.js \
  .codex-progress/tmp/deadline-benchmark after
```

Optional fourth argument selects a preserved module inside the repo; no checkout
or automatic revision switch. Timings/lock observations use real DB queries;
repair bytes count JSON of actual findMany/findFirstOrThrow results, not network
protocol bytes or retained heap. Read-only EXPLAIN ANALYZE covers candidate SELECT
and a source page, never INSERT. Raw fixture URLs/errors/plans stay ignored.
REMEDIATION_12 baseline:472d8e0. No production/million-order throughput claim.

## Scheduled tenant traversal

`scheduled-tenants.js` measures1/100/1000 synthetic organizations, each with an
active owner and one low-stock item. Both phases reuse the same private schemas/
tenants/items; after advances the UTC day to exercise equivalent fresh inserts,
and each repeat checks unchanged dedup counts. No prior events are cleared.

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/scheduled-tenants.js \
  .codex-progress/tmp/tenant-benchmark before
# Change implementation, then reuse the original fixture.
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/scheduled-tenants.js \
  .codex-progress/tmp/tenant-benchmark after
```

Optional fourth argument selects a preserved module inside the repository; phase
labels never switch Git revisions. REMEDIATION_13 uses original f93806e source
with only its two relative helper imports resolved to their unchanged modules.
Real Prisma query results count pages/max IDs/unique visited tenants; query events
count SQL. Read-only EXPLAIN ANALYZE covers Organization selection, never inserts.
Raw fixture URLs/plans stay ignored. This bounds each returned organization page,
not total DB work, heap or latency; no production capacity claim.

## Delivery during scheduled traversal

`scan-delivery.js` measures100 already committed inbox events behind1/100/1000
otherwise empty organizations. Before/after use the same schemas/tenants, adding
a fresh synthetic100-event backlog for each phase; no events/receipts are reset.
SMTP/push settings are disabled for this inbox workload. Observer polls persisted
receipts through a separate real Prisma client every5ms; first/last timings include
that observation delay. Last-tenant read marks scan traversal, not transaction
completion; query counts include worker SQL and exclude observer/setup queries.

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/scan-delivery.js \
  .codex-progress/tmp/scan-delivery-benchmark before
# Change implementation, then reuse the original fixture.
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/performance/scan-delivery.js \
  .codex-progress/tmp/scan-delivery-benchmark after
```

Optional fourth argument selects a preserved worker module inside the repo; phase
labels never check out revisions. REMEDIATION_14 baseline840a72e uses preserved
worker/scheduled sources with relative imports resolved to unchanged dependencies.
Each phase verifies100 unique committed receipts, one attempt, all tenants visited
and no worker error. Raw fixture URLs stay ignored. This workload measures inbox
latency during traversal, not native/external channel delivery or production SLA.
