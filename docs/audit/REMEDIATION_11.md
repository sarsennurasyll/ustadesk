# UstaDesk — LOW_STOCK без длительного N+1 enqueue

Дата: 2026-10-24. Продолжение POT-002 после исправления worker в REMEDIATION_10.
Baseline b66d8ef; scope — stock reminders, не весь scheduled/deadline pipeline.

## Точная причина и воспроизведение

scheduled.js загружал весь inventory tenant и active OWNER/ADMINISTRATOR, затем
делал upsert на каждую пару eligible item/recipient, удерживая Organization lock
до конца общей transaction. Фактически Prisma выполняла несколько SQL на upsert.
Regression на100 items/одного recipient зафиксировала307 SQL и упала на budget12.

В отдельном benchmark на двух recipients:100 items →607 SQL;1000 и3000 items
исчерпывали стандартные5s interactive transaction, возвращали **P2028** и
откатывали весь tenant enqueue. Никаких новых событий не сохранялось, lock
удерживался около5s. Повтор того же scan также истекал, а не восстанавливал
частичный результат. Ошибки и count0 записаны, не подменены успешными reports.

## Изменение

LOW_STOCK fanout перенесён в scheduled-stock.js: один parameter-bound
INSERT SELECT для tenant в прежней transaction после Organization FOR UPDATE.
SQL соединяет InventoryItem и OrganizationMember по organizationId и проверяет
quantity-reservedQuantity <= minimumQuantity, active и OWNER/ADMINISTRATOR.
В Node больше не передаются inventory/member arrays. Ключ low-stock:itemId:UTC-day
по-прежнему строится с тем же JS ISO UTC day, семантика источника не изменилась.

Уникальный tenant/recipient/dedup index и ON CONFLICT DO NOTHING сохраняют
существующий event целиком: ID, state, attempts, lease, timestamp и receipts.
Новые UUID — pg_catalog.gen_random_uuid(), pending/default dates — существующие
DB defaults. Внешняя отправка не выполняется. Ошибка откатывает прежнюю tenant
transaction; timeout не увеличивался, блокировка stock writers не снималась.
Прежние deadline producer, scan cadence, REST/Socket.IO payload и migrations
сохранены. ADR-046 описывает границы и отвергнутые timeout/lock обходы.

## Одна inventory fixture до/после

Реальные PostgreSQL/Prisma, те же isolated schemas, items и два recipients.
After использует следующий UTC день для эквивалентных новых inserts; история
не сбрасывается. Repeat использует тот же день и проверяет daily dedup.

| Items | Первый scan до → после, ms | Lock observation после, ms | Событий после |
|---|---:|---:|---:|
| 0 | 14.55 → 53.37 | 27.52 | 0 |
| 100 | 492.59 → 26.88 | 19.45 | 200 |
| 1000 | timeout5011.72 → 138.06 | 125.57 | 2000 |
| 3000 | timeout5009.24 → 330.34 | 316.68 | 6000 |

Каждый after scan использовал6 SQL statements (с transaction/auth-free producer
overhead). До:607 для100, а5494/4932 — частично исполненные запросы до timeout,
не полная цена успешной обработки. Inventory objects в Node:100/1000/3000 →0.
Repeat after:8.04/23.50/58.70ms, исходные события сохранены, дубликатов нет.
Пустой cold scan в этой серии стал медленнее; empty repeat4.14 →4.05ms. Малые
latency зависят от cache/connection/планирования и не являются SLA.

Lock interval — клиентский observer от завершения SELECT lock до COMMIT/ROLLBACK,
не точный server lock clock. Read-only EXPLAIN ANALYZE candidate SELECT на1000
items вернул2000 rows за3.187ms, использовал tenant InventoryItem SKU index и
OrganizationMember tenant/user index. Сам INSERT ради плана не исполнялся.
Индексы/схема не менялись. Сводка:
[evidence/scheduled-stock.json](evidence/scheduled-stock.json).

## Проверки

- **7 новых real PostgreSQL tests**: actual SQL budget/нет inventory materialization;
  sufficient/equal/reserved availability; tenant/admin/active membership и UTC-day
  dedup; parallel scans сохраняют in-flight event/attempt; настоящий CHECK fault
  откатывает enqueue; empty inventory/no recipients/live role; stock movement
  ждёт scanner lock и обратная последовательность scanner ждёт stock commit.
- Обе гонки вызывают реальный createStockService с действующей DB session и
  отдельным Prisma client. pg_stat_activity с уникальным application_name
  подтверждает именно заблокированный participant. Проверены quantity, carrying
  value и StockMovement ledger; не только результат Promise.all.
- Focused suites до последнего boundary case:37/37 pass. Полный набор после
  исправления test isolation:437/437, без пропусков и ослабления assertions.
- Первый full run дал436 pass/1 fail в старом Socket.IO dedup test. Timestamp
  evidence показывает overlap с stage-08 drain (~3.78s), который читал общую
  invocation schema и менял чужие pending→delivered revisions. Stage-08 получил
  отдельную test_run schema по существующему portalHarness pattern. Его15 tests
  и task-08-03 assertions сохранены; worker не вмешивается в соседние suites.
- Следующий full run остановился в beforeAll restore-drill (432 pass/5 pending,
  не успешный gate). Диагностический повтор настоящего pg_dump сохранил stderr:
  could not resize shared memory segment to2097152 bytes / No space left on
  device, CONTEXT parallel worker. Docker /dev/shm64MiB имел61MiB used; место на
  DB volume не исчерпано. Restore утилита теперь добавляет session-only PGOPTIONS
  max_parallel_workers_per_gather=0 к своим dump/restore connections, избегая
  parallel catalog hash. Глобальные настройки не меняются, очистки/fallback нет.
  После исправления реальные5 restore/FK/auth tests прошли; добавлена проверка
  неизменности source server setting. Итоговый437-test gate прошёл целиком,
  exit0/0 pending, с обычными PostgreSQL tools, без stderr wrappers.
- ESLint, Prisma validate/generate и реальные migrate deploy на новых test schemas:
  exit0. npm ls --all, npm audit --audit-level=critical, Android Expo export и
  portal Vite build: exit0. В audit остаются прежние3 moderate/5 high/0 critical.
- bash -n auto-codex.sh и Git diff --check: exit0. Trusted publisher перед commit
  и normal push проверяет exact tree, content policy, Gitleaks и outgoing history.

Raw logs/errors/plans/fixture URLs и builds остаются ignored в
`.codex-progress/tmp/scheduled-stock-20261024-ogl2rbke/`.
Команды: [tests/performance/README.md](../../tests/performance/README.md).
Отдельный owned Mailpit используется только локально; исходные контейнеры/volumes
и данные не удаляются. Старый PROGRESS diff не включается в commit. Runner/Skills,
36 journals/receipts и authorship attestation не переписываются.

## Ограничения

Количество SQL/Node objects снижено, но PostgreSQL всё ещё выполняет работу на
qualifying items × recipients и держит tenant lock до commit. Миллионы записей,
очень много administrators и production latency этим замером не сертифицированы.
Organization traversal и deadline N+1 пока прежние: крупный deadline backlog
может снова исчерпать timeout. Этот блок исправляет подтверждённую stock-причину,
не объявляет весь POT-002 закрытым. Device/external delivery/production не запускались;
облачные Actions и billing не являются источником этих локальных результатов.
