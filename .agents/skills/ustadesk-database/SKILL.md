---
name: ustadesk-database
description: "Design and verify UstaDesk PostgreSQL/Prisma relations, additive migrations and transactional invariants. Use when changing schema, constraints, queries or stock/payment consistency."
---

Inspect schema.prisma, existing migration SQL and the affected module queries before editing. Treat every existing migration as potentially applied: never edit it; add a new additive migration. Confirm the runner-provided dedicated localhost test database before commands. Do not infer safety from a disposable-looking name.
Express tenant ownership in constraints and related lookups, not only a controller filter. Choose nullability, uniqueness and indexes from actual writes and list queries. For introducing a required field, use an additive expansion/backfill-compatible design without destructive automatic data cleanup; block and document work requiring manual data transformation.
For stock, payments, reservations or order numbering, read [transaction invariants](references/transactions.md). Prove correctness with concurrent independent connections and repeat requests, including a rollback/failure path.
Run installed Prisma validate/generate and migrate deploy using the supplied test URL. Test persistence and relation constraints through the real API/DB; generated client types or mocks do not prove a migration. Update ERD/module ownership when it changes; preserve SQL history and record rollout constraints.
