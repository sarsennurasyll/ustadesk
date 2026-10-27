# 26 — Database-owned notification scheduling timestamps

## Trigger and cause

During CX-01 full verification, the unchanged scan-delivery regression again found
one EMAIL PENDING/attempts0 where both committed channels must be claimable before
the final tenant's read barrier. Inbox records had been delivered. This reproduced
the earlier observed failure; it was not an SMTP transport failure.

Prisma `@default(now())` supplied its client/engine timestamp for NotificationEvent
and NotificationDelivery.availableAt, while both claim queries compare against
PostgreSQL `NOW()`. A real100ms transaction delay separates the clocks: before the
fix, event timestamp differed from DB transaction start by119ms, channel by109ms.
The client default can put a newly committed immediate channel ahead of a nearby
DB claim time. No retry-window bypass, artificial queue sleeps or relaxed assertions
are needed to fix the producer of the timestamp.

## Change

Only these two Prisma defaults become `@default(dbgenerated("CURRENT_TIMESTAMP"))`.
Prisma now delegates the default to PostgreSQL. The schema-to-schema offline diff
(no URL/shadow database) generated the new additive migration
`202610260025_notification_database_clock`: two ALTER COLUMN SET DEFAULT statements.
Existing default SQL is reaffirmed; no rows, explicit schedules, retries, leases,
backoff, dedup keys, membership checks or prior migrations are modified. No DML,
reset, baseline, DROP/TRUNCATE or history edits occur.

## Evidence

Private `.local/tmp/cx-01-20261026/`:

- `clock-before.json`: event default119ms divergence; subsequent DB crash preserved.
- `clock-channel-before.json`: independent channel-only reproduction109ms divergence
  after the database recovered; other cases were intentionally not selected here.
- `clock-after.json`:20/20 passed (three real DB clock/future-retry regressions,
  four existing scan-delivery cases and13 transport unit cases), no skipped cases.
- `clock-schema-diff.sql`, `clock-generate.log`: actual offline diff/client generation.

The new regression proves real persisted default timestamps and immediate claims
for both queue types. A separate case retains explicit future RETRY event/channel
rows byte-for-byte, attempts unchanged. Existing scan barriers/concurrency/stop
checks remain. Full cumulative verification passed in `.local/quality/20261027-145431-ac737f2b/`:
764 application tests,84 Python tests, Prisma, lint, critical audit, Android/portal
builds and HTTP/DB probe. Final focused clock/scan/transport recheck20/20 passed
(`final-focused.json`). These checks do not declare Internal Alpha complete.

## Separate infrastructure incident

At26.10.2026 00:18 local time, PostgreSQL17 test container logged signal11 / SIGSEGV
and automatic recovery during fixture migrations. The private Docker log and
subsequent authenticated SQL/readiness check are retained. It is a distinct,
previously observed PostgreSQL/ARM environment failure; this timestamp correction
does not claim to fix that engine crash. No container/volume/data was removed.
