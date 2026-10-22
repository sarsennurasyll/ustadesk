---
name: ustadesk-context
description: "Resume one UstaDesk subtask across independent Codex sessions; reconstruct minimal context and maintain concise technical memory. Use at task start and when recording durable decisions."
---

Read docs/DEVELOPMENT_CONTEXT.md and the relevant rows of docs/MODULE_MAP.md first. Use the runner's task ID, criteria, dependencies and evidence paths; PROGRESS.md and runner states own execution status.
Inspect git status and the relevant diff, including untracked files. Read only the current task's plan section, its dependency report summaries, and files reached from the module map. Search PRODUCT_SPEC.md by the affected feature; read a full section only when its scope is needed. Never bulk-read node_modules, generated clients, exports, coverage or every skill.
Make a short task-local plan with a concrete deliverable and test command. Continue existing partial changes. A failed prior attempt is diagnostic evidence, not permission to recreate files or redo confirmed tasks.
Before the final report, update technical memory only when facts changed: module ownership in MODULE_MAP, accepted boundary decisions in DECISIONS, API pointers/contracts in api-contract, continuation hazards in DEVELOPMENT_CONTEXT. Keep planned and implemented facts distinct. Do not copy task history, secrets, client data or transcripts into memory. Use paths and decision IDs instead of duplicated long explanations. Record blockers in report limitations/next_steps; leave runner-owned status untouched.
