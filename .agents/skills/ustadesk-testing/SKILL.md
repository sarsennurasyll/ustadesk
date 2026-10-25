---
name: ustadesk-testing
description: "Verify, debug and review a UstaDesk subtask with focused behavioral tests and existing cumulative gates; maintain local-only GitHub CI. Use on bug fixes, regressions, cross-module checks and review."
---

Start with the smallest observable failure or changed behavior, then follow its owning module and dependencies. For debugging, capture a minimal reproducer and one falsifiable cause, fix that cause and rerun the reproducer. Do not mask an error by relaxing validation, changing expected status codes or skipping a test.
Choose real unit assertions for pure logic and real Express/PostgreSQL integration for authorization, persistence, migration and transaction behavior. Fixtures use unique synthetic identities and additive setup without clearing shared data. Mock only isolated external adapter boundaries. Read [review and regression](references/review.md) for a risky diff, concurrency bug or CI change.
Keep the existing per-task and per-stage test suites, minimum assertions and independent probes. A report must contain actual passed assertions, no skipped/todo/pending cases. Run deterministic checks from scripts/quality/check.py and focused regressions; inspect actual reports rather than claiming correctness from a success flag.
Review the final affected diff once for concrete defects, including related unchanged callers and untracked sources. Fix confirmed defects within scope and add a regression test; report unresolved risks. This self-review is not an independent security audit.
CI runs lint/tests/build only, with isolated local services and no deployment/publish. Never expose runtime secrets through logs or artifacts. Report commands, exit status, scope and untested native/external behavior concisely; ordinary verified commits/push follow AGENTS.md and owner authorization; quality tools never publish.
