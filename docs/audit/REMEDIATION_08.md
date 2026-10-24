# UstaDesk — SQL-сверка складской страницы

Дата: 2026-10-24. Продолжение AUD-005 после financial fix в REMEDIATION_07.
Baseline source: 7523eba. Финансовый отчёт, Skills, runner, migrations и прежние
Git transaction journals не изменены. AUD-006/worker capacity остаются отдельно.

## Причина и исправление

Страница InventoryItem была ограничена pageSize, но include загружал всю историю
movements/reservations/CONSUME operations выбранных товаров. Один synthetic item
с 1000 historical cycles передавал в Node около 2 MB/call. JS BigInt затем
сворачивал эту историю до трёх ledger totals.

Теперь исходная tenant-scoped страница выбирает шесть scalar fields, а
reconciliation-query.js агрегирует только её server-selected IDs через Prisma.sql.
Movement quantity/value, CONSUME quantity/value и active RESERVED quantity
считаются независимо до joins, без multiplication нескольких журналов. Все
источники и reservation/operation relation дополнительно проверяют tenant.

Numeric SUM и text results сохраняют точность больших/signed ledgers; Node
BigInt считает только differences bounded page. Current quantity/reservedQuantity
остаются JSON numbers, денежные/ledger/difference поля — integer strings.
Товары без истории получают нули; пустые страницы пропускают aggregate, но
сохраняют правильный total. Сортировка name/id, page bounds/max100, no-store и
OWNER/ADMINISTRATOR сохранены. Page, totals и count читаются в одном прежнем
RepeatableRead. Сверка не меняет balances, не удаляет историю и не скрывает drift.
Нет новой зависимости, DDL или изменения API payload. ADR-043/OpenAPI обновлены.

## До/после на одной synthetic DB

15 измерений плюс warmup на тех же schema/actors/items/journals. Один cycle:
receipt +5, adjustment -1, consumed reservation -1, released reservation;
сохранённая стоимость 101 tiyn/unit, итог +3 units/+303 tiyn. В конце есть
active reservation. Case с 25 items проверяет page 2/size5 и off-page history.

| Данные | p50 до → после, ms | p95 до → после, ms | Bytes в Node за 15 reads: до → после |
|---|---:|---:|---:|
| Нет товаров | 4.64 → 5.02 | 6.63 → 10.13 | 30 → 30 |
| Один товар, пустая история | 5.42 → 5.83 | 23.48 → 27.83 | 6615 → 4485 |
| Один товар, 100 cycles | 14.57 → 6.75 | 18.49 → 12.02 | 3040665 → 4665 |
| Один товар, 1000 cycles | 88.35 → 7.88 | 114.09 → 13.64 | 30364365 → 4725 |
| 25 товаров × 10 cycles, page 2/5 | 10.39 → 7.81 | 11.84 → 10.32 | 1567965 → 22905 |

Для длинной истории получаем около 315 bytes/call вместо 2.02 MB: scalar item
и aggregate row. Возвращаемое количество строк теперь до 2×pageSize; nested
истории не пересекают границу Node. SQL count с auth/transaction: 12 → 10/call
для непустой истории; empty tenant — 9/call в обеих версиях.

Heap delta за 15 reads на 1000 cycles: около 70.6 MB → 3.38 MB. Это не
peak/retained allocation и не доказательство memory leak. First-after, который
пересекался с focused tests, дал p50 18.11 ms; повтор без них — 7.88 ms. Обе
серии сохранены. Мелкая/пустая история имеет небольшой overhead; production
SLA по этим локальным значениям не заявляется. Численная сводка:
[evidence/stock-reconciliation.json](evidence/stock-reconciliation.json).

Read-only EXPLAIN (ANALYZE, BUFFERS) в dedicated test DB вернул root rows 1/5
для selected pages, execution около 3.49/1.35 ms. Existing item/movement indexes
используются. Reservation/operation queries могут scan/filter более широкую
историю в PostgreSQL: все DB CPU/working-memory costs не стали O(pageSize).
Поэтому новые speculative indexes не добавлены; raw plans/params остаются private.

## Фактические проверки

- **8 новых real API/PostgreSQL tests**: независимые ledger sums без fanout,
  empty history, stable pagination/ties/count/out-of-range, populated foreign
  tenant/RBAC/strict query, quantity/value/reserved drift без исправления, exact
  aggregate выше Number.MAX_SAFE_INTEGER, actual returned page/aggregate objects,
  rollback и coherent snapshot при независимом writer commit.
- Snapshot test останавливает настоящий reader после page SELECT, затем другой
  DB transaction меняет balance+journal и добавляет товар. In-flight report
  возвращает прежние page/totals/count; следующий видит committed изменения.
  Это query observer/barrier, не mocked response или подмена Prisma result.
- Focused suites: **18/18 passed**, exit 0; прежние financial-aggregation и
  task-06-04 assertions сохранены. В deliberate drift fixture легальные Decimal
  entries намеренно не совпадают с текущим balance; negative delta точная.
- Весь Vitest: **412/412 passed**, 86 files, 0 failed/pending, exit 0 (86.6 s).
  Прежние concurrency/idempotency/refunds/reservations/full workflow включены.
- Automation: **188/188 passed**, exit 0 (99.8 s), включая Git local mock remotes
  и interruption recovery; настоящая публикация выполняется после gates.
- ESLint, bash -n auto-codex.sh, Prisma validate/generate: exit 0. Свежие schemas
  тестов применили реальные неизменённые migrations; никаких reset/drop/prune.
- Git diff/whitespace, existing publication policy, Gitleaks и outgoing history
  tree проверяются перед обычным push. PROGRESS с прежним runner diff исключён
  из commit; runner journals/SHA/receipts вручную не переписываются.

Evidence: `.codex-progress/tmp/remediation-08-20261024/` — focused/full tests,
automation log, checks, before/after benchmark, stock plans. Private session
fixtures, request keys, SQL params, ENV и raw logs остаются ignored. Команды:
[tests/performance/README.md](../../tests/performance/README.md).
Полный suite использовал отдельный loopback Mailpit; original containers/data
не останавливались. Own temporary Mailpit останавливается после checks.

## Ограничения и следующий блок

AUD-005 full-history materialization в Node устранена для financial и selected
stock pages в проверенном scope. Полная SQL lifetime aggregation/deep offsets
по-прежнему зависят от размера данных. Native UI здесь не менялся; emulator,
iOS, standalone release и production capacity этим SQL-блоком не сертифицируются.
Следующий audit блок — AUD-006: per-socket polling и его DB load, с сохранением
revocation/tenant/assigned-repair доступа. Исходные audit findings исторические.
