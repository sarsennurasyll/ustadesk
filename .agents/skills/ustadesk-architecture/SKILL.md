---
name: ustadesk-architecture
description: "Design or change UstaDesk module boundaries, shared contracts and cross-module flows; assess refactors against accepted decisions. Use for architectural work, not routine isolated endpoint changes."
---

Start from docs/architecture.md, affected MODULE_MAP rows and accepted decision IDs. Identify the owner of each invariant before changing boundaries: Express owns policy/domain transactions; Prisma owns persistence; mobile and portal consume contracts.
Trace the shortest affected path from screen or route through service/policy to transaction and emitted event. Prefer extending the owning module. Introduce an abstraction or dependency only for a demonstrated current need; avoid duplicate services and a second source of truth.
For a boundary change, compare the smallest compatible option with one plausible alternative. Record the decision, reason, affected callers and consequence in DECISIONS; mark superseded decisions explicitly. Do not silently rewrite established choices.
Check API consumers, shared validation, background workers and acceptance probes before changing an interface. Keep compatibility or make the related changes within the authorized subtask. A module map entry describes actual files only after they exist. Preserve the current CX scope and required quality gates.
