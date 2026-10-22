---
name: ustadesk-performance
description: "Measure and improve UstaDesk PostgreSQL query or React Native interaction performance without changing tenant, money or inventory semantics. Use for a demonstrated bottleneck, not speculative optimization."
---

Capture a reproducible baseline on representative synthetic data: query count/latency, pagination workload or a specific mobile interaction. Inspect the actual hot path before proposing indexes, memoization, caching or another dependency.
For database work, inspect query plans with EXPLAIN and existing indexes; use EXPLAIN ANALYZE only for safe reads against the dedicated test DB because it executes SQL. Bound list queries and remove measured N+1 behavior. Plan an additive index migration; note build/lock costs instead of assuming production rollout is safe.
For mobile work, distinguish rendering, network and DB delay. Measure list rendering, expensive transformations and Query invalidation before memoizing. Preserve organization-scoped cache keys and correctness on reconnect.
Compare before/after using the same workload and state uncertainty. Run regression checks for tenant isolation, monetary totals, concurrent stock operations and data freshness. Revert an ineffective change within the task diff; do not remove user work or rewrite history. Record evidence and tradeoffs, not unsupported performance claims.
