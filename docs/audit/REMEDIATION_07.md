# UstaDesk — SQL-агрегация финансового отчёта

Дата: 2026-10-24. AUD-005, financial endpoint. Складская сверка и AUD-006
Socket.IO этим блоком не исправляются. Предыдущая опубликованная версия:
`b27a136`; runner state, Skills, Git transaction journal и миграции не меняются.

## Причина и изменение

`reports/service.js` загружал все tenant orders и nested estimates/payments/
refunds/discounts/reservations/operations, затем сокращал их через JS BigInt.
В synthetic workload из 1000 заказов один вызов возвращал в Node около 3.16 MB
истории, хотя HTTP response требовал только девять сумм.

Теперь `reports/financial-query.js` строит один параметризованный Prisma.sql
запрос. Каждый journal предварительно агрегируется по order внутри tenant;
только затем joins с tenant orders. Это предотвращает multiplication нескольких
платежей/возвратов/скидок/списаний. Latest estimate выбирается по version DESC.
PostgreSQL numeric SUM и cast в text сохраняют integer tiyn без Number/float
или ограничения итогов диапазоном bigint. В Node возвращается одна строка.

Сохранены active membership + OWNER/ADMINISTRATOR, no-store, строгий query,
RepeatableRead и все правила ADR-025: delivered revenue, отдельный cash/refunds,
историческая CONSUME себестоимость, WIP, отменённые заказы, долг/кредит отдельно
по каждому order без взаимозачёта клиентов. Нет cache/staleness, изменения HTTP
полей, ledger writes, DDL, нового индекса или зависимости. Старый pure
financialTotals export сохранён для прежних callers/tests. ADR-042.

## До/после на одной базе

Три synthetic tenants с 0/100/1000 orders; multiple payments/refunds/discounts,
latest estimates, consumed/released reservations, null и большие цены. По 15
измерений плюс warmup; каждый ответ сравнивается с точным прежним per-order
расчётом. В обеих фазах одни schema/actors/data, без перезаполнения журнала.

| Orders | p50 до, ms | p50 после, ms | p95 до/после, ms | Возвращаемые bytes за 15 reads: до → после |
|---:|---:|---:|---:|---:|
| 0 | 4.16 | 8.08 | 6.38 / 12.53 | 30 → 2745 |
| 100 | 25.02 | 6.82 | 33.01 / 9.03 | 4724835 → 3510 |
| 1000 | 197.77 | 10.25 | 366.41 / 14.82 | 47472195 → 3645 |

На 1000 orders: вместо 1000 nested order rows за вызов — одна aggregate row
около 243 bytes; SQL count включая auth/transaction снизился с 14 до 8/call.
Heap delta за 15 reads: около 95.5 MB до и 2.38 MB после; это не peak/retained
memory и не доказательство устранения leak. First-after p50 был 14.89 ms при
параллельных focused tests; repeat после завершения suites — 10.25 ms. Оба
результата сохранены, производственный SLA не заявляется.

Для пустого tenant latency выросла: у SQL aggregate есть накладные расходы и
всегда одна строка нулей. Это принятый локально измеренный tradeoff за устранение
передачи всей истории при росте. База всё ещё читает lifetime history; её CPU,
working memory/temporary spill и длительность snapshot не стали O(1).

EXPLAIN (ANALYZE, BUFFERS) выполнен только для read query в dedicated test DB.
Root output — 1 row; dominant 1000-order tenant использует sequential scans и
hash aggregates/joins. Существующие organization-leading indexes проверены;
добавлять новый индекс без выигрыша по этому plan не потребовалось. Raw plan
с параметрами остаётся private. Публичная численная сводка:
[evidence/financial-aggregation.json](evidence/financial-aggregation.json).

## Проверки

- **6 новых real HTTP/PostgreSQL tests**: empty contract/RBAC, per-order exact
  comparison выше JS safe integer, populated foreign tenant, фактическое число
  возвращённых строк через Prisma query extension, rollback и отдельный
  concurrent writer commit с двумя платежами. Никакой подмены DB/query results.
- Focused report suites: **11/11 passed**, exit 0; прежние task-06-04 и unit
  assertions сохранены. Новый suite дополнительно подтверждает, что Node не
  материализует order history.
- Весь Vitest: **404/404 passed**, 85 files, 0 failed/pending, exit 0 (77.8 s).
  Включены прежние stock/payment concurrency, idempotency, refund, tenant и
  полный end-to-end repair workflow suites.
- Automation: **188/188 passed**, exit 0 (93.4 s), включая local mock Git push и
  recovery. Настоящая публикация выполняется отдельно после gates.
- ESLint, bash -n auto-codex.sh, Prisma validate/generate: exit 0. Новые migrations
  не требуются; real suites применили неизменённые migrations в новых test schemas.
- Git diff/whitespace, publication content policy, полный tree/history scan и
  Gitleaks проверяются перед обычным push в codex/ustadesk-development; PROGRESS
  с прежним runner diff в этот commit не включается.

Evidence: `.codex-progress/tmp/remediation-07-20261024/` — before/after benchmark,
focused/full-tests JSON, automation log, checks.json, financial-plan.json. Private
fixture, tokens, query parameters и ENV остаются вне Git. Команды и методика:
[tests/performance/README.md](../../tests/performance/README.md). Полный suite
использовал отдельный loopback Mailpit; исходные services/data не перезапускались.

## Что дальше

AUD-005 частично закрыт: financial full-history materialization устранена.
Stock reconciliation ещё загружает историю выбранных paginated items;
AUD-006 per-socket polling и POT-002 worker capacity остаются. Изменения native
UI отсутствуют, повторный emulator/device/release прогон этому SQL-блоку не
приписывается. Исходные audit findings остаются историческим baseline.
