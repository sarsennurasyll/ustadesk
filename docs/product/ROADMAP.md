# UstaDesk — Roadmap в Goal Mode

Направление: [Master Report](UstaDesk_Product_Strategy_UX_UI_Master_Report.md).
Исполнение: [TASK_STATUS](TASK_STATUS.md), решения: [PRODUCT_DECISIONS](PRODUCT_DECISIONS.md).
Старые 9 этапов/36 задач — baseline, не новая очередь. [H]/[R] требуют проверки.

| Организационная фаза Goal | Задачи/объём | Состояние |
|---|---|---|
| 0 — миграция процесса | импорт, registry, backup, retirement runner, перенос checks/Docker/CI, инструкции | VERIFIED |
| 1 — Foundation | CX-01 VERIFIED; CX-02 BLOCKED external (local prep tested); CX-04 VERIFIED; CX-07 VERIFIED; CX-05 VERIFIED; CX-11 VERIFIED; остальные проверяются до изменения | IN_PROGRESS |
| 2 — Design System | CX-20, CX-21, CX-24, CX-26 | PENDING |
| 3 — Core UX | CX-08–10, CX-12–19, CX-22–23, CX-27, CX-32 | PENDING |
| 4 — Web/Desktop | CX-30 spike → CX-31 при положительном решении и готовых зависимостях | PENDING |
| 5 — Internal Alpha | workflow/E2E/security/performance/visual; CX-28–29 при готовых зависимостях | PENDING |
| После основного MVP | CX-25, CX-34–39 по фазам/приоритетам источника и business/provider gates | DEFERRED |

Эти номера не заменяют фазы A.1. Полный dependency gate — VERIFIED, не наличие файла.
При внешней блокировке выбирать независимую задачу, не объявлять зависимость выполненной.
P0 раньше P1 при готовых зависимостях; P2 не задерживают MVP.

## Фаза 0

- [x] Полный Markdown импортирован, byte equality/SHA подтверждены.
- [x] Зарегистрированы все39 исходных CX ID, приоритеты, зависимости и acceptance.
- [x] Ветка/origin/identity и отсутствие старого runner process проверены.
- [x] Private source/state archive и Git bundle созданы и проверены.
- [x] Независимые checks перенесены; очередь Codex/retries/publication loop удалена.
- [x] Docker/CI/restore/dev tooling не зависят от auto-codex.sh или удалённых файлов.
- [x] AGENTS/Skills/актуальные инструкции согласованы с Goal Mode.
- [x] Post-migration local gates:744 app cases, independent HTTP/DB, builds, static/security tests.
- [x] Обычная публикация migration commit и exact remote SHA подтверждены:
  `a27d33d6c193ef06f281f7269e40bc628ffa79ca` (ветка codex/ustadesk-development).

## Gates

Прежние task/stage suites сохраняются. Backend: real HTTP/PostgreSQL, tenant/RBAC,
ошибки, повторы, concurrency. По scope: lint, Prisma validate/generate/additive test
migrations, full Vitest, critical npm audit, Expo export, web build, secrets/history
review, diff whitespace. UI требует поведения компонентов и доступных реальных
рендеров ru/kk/en/light/dark; export не заменяет visual/device proof.
Failed runs сохраняются. Production, stores, платные ресурсы, реальные сообщения/
платежи и history rewrite требуют отдельного разрешения; внешние шаги BLOCKED.
