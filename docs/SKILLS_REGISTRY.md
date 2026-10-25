# UstaDesk — проектные Agent Skills

Все восемь instruction-only Skills сохранены в `.agents/skills/`.
Goal выбирает релевантные навыки по текущей CX-задаче и MODULE_MAP; обычно 2–4,
references — только по необходимости. Очереди NN-MM и обязательного runner нет.
Ни один Skill не даёт дополнительных разрешений, права на внешнюю отправку или
установку plugins. AGENTS.md и прямое актуальное указание владельца приоритетны.

| Имя | Назначение / активация | Установка | Исторические этапы baseline |
|---|---|---|---|
| `ustadesk-context` | Resume one UstaDesk subtask across independent Codex sessions; reconstruct minimal context and maintain concise technical memory. Use at task start and when recording durable decisions. | `.agents/skills/ustadesk-context/SKILL.md` | 01,02,03,04,05,06,07,08,09 |
| `ustadesk-architecture` | Design or change UstaDesk module boundaries, shared contracts and cross-module flows; assess refactors against accepted decisions. Use for architectural work, not routine isolated endpoint changes. | `.agents/skills/ustadesk-architecture/SKILL.md` | 01,07,09 |
| `ustadesk-backend` | Implement or debug UstaDesk JavaScript Express modules, REST contracts, background workers and local adapters. Use for server behavior and API design; migration design belongs to ustadesk-database. | `.agents/skills/ustadesk-backend/SKILL.md` | 01,02,03,04,05,06,07,08 |
| `ustadesk-mobile` | Implement or debug UstaDesk React Native Expo screens, routing, forms, auth bootstrap and reconnect behavior in JavaScript/JSX. Does not cover EAS deployment or the Vite customer portal. | `.agents/skills/ustadesk-mobile/SKILL.md` | 01,02,03,04,05,08 |
| `ustadesk-database` | Design and verify UstaDesk PostgreSQL/Prisma relations, additive migrations and transactional invariants. Use when changing schema, constraints, queries or stock/payment consistency. | `.agents/skills/ustadesk-database/SKILL.md` | 01,02,03,04,05,06,08,09 |
| `ustadesk-security` | Review or implement UstaDesk authentication, role policy, tenant isolation, public links, file ACL and socket authorization. Use on trust boundaries or an explicitly scoped security review. | `.agents/skills/ustadesk-security/SKILL.md` | 02,04,05,07,08,09 |
| `ustadesk-testing` | Verify, debug and review a UstaDesk subtask with focused behavioral tests and existing cumulative gates; maintain local-only GitHub CI. Use on bug fixes, regressions, cross-module checks and review. | `.agents/skills/ustadesk-testing/SKILL.md` | 01,02,03,04,05,06,07,08,09 |
| `ustadesk-performance` | Measure and improve UstaDesk PostgreSQL query or React Native interaction performance without changing tenant, money or inventory semantics. Use for a demonstrated bottleneck, not speculative optimization. | `.agents/skills/ustadesk-performance/SKILL.md` | 09 |


Проверка структуры/ссылок/отсутствия executables:
`python3 -B scripts/quality/check.py --static`.
Она не запускает модель и не проверяет следование модели инструкциям.

`docs/product/TASK_STATUS.md` владеет CX статусом; техническая память —
DEVELOPMENT_CONTEXT/MODULE_MAP/DECISIONS. До VERIFIED нужны реальные acceptance
checks, evidence и commit. Исторические36 задач/receipts не переписываются.

Исходные исследования кандидатов, лицензии, версии, CLI discovery и прежние
результаты101 тестов сохранены в
[архивном реестре](archive/legacy-development/SKILLS_REGISTRY.md).
Это исторические результаты, а не новая проверка CLI/model behavior.
