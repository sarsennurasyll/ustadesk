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
