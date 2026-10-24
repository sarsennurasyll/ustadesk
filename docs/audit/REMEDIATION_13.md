# UstaDesk — изоляция ошибок обхода организаций

Дата: 2026-10-24. Продолжение POT-002, baseline f93806e. Scope — scheduled tenant
traversal и checkpoint остановки worker. Предыдущие stock/deadline fixes сохранены.

## Воспроизведение

scheduled.js одним findMany читал все Organization.id и последовательно запускал
tenant transactions. Любая ошибка прерывала весь обход. Реальный PostgreSQL CHECK
на LOW_STOCK первого synthetic tenant откатывал его уже созданный DEADLINE и не
давал обработать три здоровые организации:0 вместо6 событий. Два faults в разных
tenants проверяют продолжение после каждой ошибки; это не mock сообщения об ошибке.
Worker с fault первого tenant не доставлял два здоровых inbox события.

Два barriers приостанавливают настоящий page read или RepairOrder query внутри
tenant transaction. Stop вызывался до release, однако старый worker всё равно
создавал события во всех трёх tenants вместо0/1. Воспроизводящие8 cases на старом
коде:1 pass/7 fail. После исправления те же assertions проходят; подтверждающий
baseline report не перезаписан.

## Изменения

- Organization.id читаются keyset страницами100 по id ASC/gt; одна now/UTC дата
  для всего scan, без полного массива организаций в runtime.
- Каждая организация сохраняет прежние lock и whole-tenant transaction. После
  ошибки её inserts откатываются, здоровые tenants продолжают обработку. Первая
  ошибка сохраняется и выбрасывается после обхода; ложного success нет. Ошибка
  чтения следующей страницы отклоняет вызов немедленно. Raw errors не логируются.
- Worker передаёт внутренний shouldStop checkpoint: после in-flight read/tenant
  больше не приобретает следующий tenant или inbox/channel claim. Уже начатая
  transaction завершается/откатывается; stop ожидает её без удаления данных.
- При следующем scan cursor начинается заново, прежний dedup сохраняет IDs,
  attempts/leases/history. После исправления synthetic stock condition без удаления
  constraints failed tenants успешно создают свои DEADLINE; здоровые IDs прежние.

Timeout не увеличен; schema/migrations/dependencies, REST/OpenAPI и producer
contracts не изменены. ADR-048 описывает решение и границы.

## Измерения

Один owner и low-stock item на tenant, те же isolated schemas в обеих фазах;
after меняет только UTC день для эквивалентных новых inserts. Repeat не меняет
дату и проверяет отсутствие duplicates. На100/1000 точное кратное100 даёт ещё
одну пустую страницу для завершения; она входит в число запросов.

| Tenants | Первый scan до → после, ms | SQL до → после | Max IDs/result до → после | Events после |
|---|---:|---:|---:|---:|
| 1 | 16.40 →20.14 | 6 →6 | 1 →1 | 1 |
| 100 | 252.33 →270.34 | 501 →502 | 100 →100 | 100 |
| 1000 | 2956.75 →2883.33 | 5001 →5011 | 1000 →100 | 1000 |

Repeat1000:2622.78 →3073.78ms; ускорение не заявляется. Цель — изоляция отказов
и ограничение одного результата, а не уменьшение per-tenant SQL. Read-only plan
на1000 вернул100 IDs за0.213ms, Seq Scan + top-N sort; planner estimate204 rows,
actual1000. Новые индексы не добавлены; DB read work не ограничено100 строками.
Это локальные samples с влиянием cache/нагрузки, не SLA и не retained heap.
Сводка: [evidence/scheduled-tenants.json](evidence/scheduled-tenants.json).

## Проверки

- **8 новых PostgreSQL tests**:1/100/106 tenants и границы страниц/projection/dedup;
  два SQL faults, whole-tenant rollback, здоровые6 events и recovery8 без замены
  прежних IDs; stop во время read/transaction с0/1 committed events; healthy inbox
  delivery после fault и только фиксированный failure code; настоящий page-read
  error по несуществующей private schema остаётся ошибкой.
- Focused tests: **58/58 pass**. Полный Vitest: **453/453 pass**,0 failed/pending,
  exit0. Прежние suites/assertions/timeouts сохранены; real concurrency/lease/
  tenant/stock tests выполняются вместе с новыми.
- ESLint, Prisma validate/generate и migrate deploy новых private test schemas:
  exit0. npm ls --all и npm audit --audit-level=critical: exit0; остаток прежний
  3 moderate/5 high/0 critical, эти advisory не закрывались в этом блоке.
- Android Expo export и portal Vite build: exit0. bash -n auto-codex.sh и Git diff
  --check: exit0. **208/208 automation tests pass**, включая mock commit/push и
  восстановление, без публикации из тестов в настоящий GitHub. Trusted publisher сканирует tree/content/
  Gitleaks/outgoing history, делает обычный commit/push с exact remote SHA check.

Raw evidence: `.codex-progress/tmp/scheduled-tenants-20261024-0rck1hcy/`;
воспроизводимые команды: [tests/performance/README.md](../../tests/performance/README.md).
Runtime URLs/logs/plans/builds остаются ignored; SMTP только отдельный owned
Mailpit. PROGRESS diff и2034 прежних runner state/evidence records сохраняются;
Skills, journals и authorship attestation не переписываются.

## Ограничения

Cursor временный; новые IDs до cursor попадут в следующий scan. Общего snapshot
всех организаций нет. Ошибка одного tenant не ломает другие, но длительность его
lock/transaction по-прежнему задерживает их. Full scan предшествует inbox/channel
turn; incremental delivery между tenant steps — отдельная возможная работа после
нового измерения. Fanout/total SQL/общая латентность не ограничены размером страницы.
Нативное устройство и production capacity не проверялись; внешних отправок нет.
