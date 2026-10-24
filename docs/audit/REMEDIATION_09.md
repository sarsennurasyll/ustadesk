# UstaDesk — общий Socket.IO dispatcher

Дата: 2026-10-24. Локальное исправление AUD-006, baseline 404a9b7.
Исходные audit findings остаются историческими. Runner, 36 task journals,
authorship attestation, Skills, Docker-конфигурация и миграции не изменены.

## Причина и результат

Каждый socket имел отдельный timer: auth Session/membership до и после данных,
recipient outbox с inbox/channel relations и REST-visible intake IDs. Число SQL
зависело от количества соединений, включая простаивающие вкладки одного сотрудника.
Новый behavioral budget сначала воспроизвёл дефект: 60 SQL для одного и 313 для
пяти разных сотрудников за 600ms при poll80ms; прежняя реализация не прошла gate.

Теперь один последовательный dispatcher на HTTP server обрабатывает до 128
различных credentials в пакете. Общие credentials разделяют чтения; отдельные
сессии одного member всё ещё независимо отзываются. Минимальные live grants
выбираются пакетно; signature/issuer/audience/type/subject/JWT expiry, Session
expiry/revocation, active membership и неизменность tenant/member/role проверяются
до и после чтения данных. Email/password/refresh hash не нужны batch projection.
TTL-кеша разрешений нет. Таймер access expiry, server-owned rooms и FORBIDDEN
на client events сохранены.

Parameter-bound LATERAL queries сохраняют по 100 последних outbox events для
каждого recipient и по 100 intake IDs для tenant/assigned visibility. Нет общего
LIMIT, который позволяет одному получателю вытеснить остальных. Delivery revision
учитывает inbox id и channel/state/attempts; sequence/dedup остаются отдельными
для каждого socket. Только прежние data-free hints, без repair/customer payload.
Циклы не перекрываются, без клиентов SQL не выполняется, shutdown дожидается
pending reads. Ошибка БД отключает затронутый пакет. ADR-045.

## Один и тот же локальный workload

Реальные Socket.IO, Prisma и PostgreSQL; одна synthetic schema, те же principals.
Default poll1000ms, warmup2s, окно5s, handshakes не входят в измерение.

| Разных сотрудников | SQL за 5s до → после | SQL/сек до → после |
|---|---:|---:|
| 1 | 50 → 30 | 10 → 6 |
| 5 | 250 → 30 | 49.98 → 6 |
| 129 | 6410 → 60 | 1281.43 → 12 |

129 проверяет переход ко второму пакету. Before использовал сохранённый baseline
socket module с прежним authenticate; after — текущую реализацию. Без checkout,
reset или изменения исходной истории. Численная сводка:
[evidence/socket-dispatcher.json](evidence/socket-dispatcher.json).

Read-only EXPLAIN ANALYZE: notification recipient index, Notification event key,
delivery event/channel key и RepairOrder_workspace_order_idx используются;
execution около 0.43ms/0.13ms для idle empty workload. Это не оценка delivery
throughput на populated tenants. Новые индексы и зависимости не добавлены.

## Выполненные проверки

- До исправления: **412/412 tests** passed; новый SQL-budget test failed.
- После: **422/422 tests**, 0 failed, exit0; прежние task/acceptance suites включены.
- **10 новых real PostgreSQL/Socket.IO tests**: SQL budget/zero-client idle,
  latest100 per recipient без starvation/foreign leakage, отдельный отзыв двух
  сессий одного member, delivery revisions и duplicate tabs, 129 sessions,
  revoke/role/inactive во время реального async read, shutdown drain без overlapping
  polls, fail-closed на настоящую PostgreSQL division-by-zero ошибку.
- Race tests приостанавливают reader после настоящего SELECT, применяют mutation
  другим DB client и отпускают reader. Results не подменяются; hints после потери
  доступа отсутствуют. Прежние assigned technician, organization switch, expired
  JWT, rollback, reconnect ordering и API/tenant tests также прошли.
- ESLint, Prisma validate, npm ls --all, npm audit --audit-level=critical: exit0.
  Audit не полностью чистый: 3 moderate/5 high/0 critical, как в baseline.
- Android Expo export и Vite portal build: exit0. Device/emulator здесь не проверены.
- bash -n auto-codex.sh и Git diff --check: exit0. Automation code не изменялся.

Raw checks/fixtures/plans/builds: `.codex-progress/tmp/local-check-20261024-zy0g1wzj/`.
Benchmark commands: [tests/performance/README.md](../../tests/performance/README.md).
Секреты ENV, synthetic tokens/SQL params и builds остаются ignored. Full suite
использовал отдельный temporary Mailpit; существующие четыре project services,
volumes и данные не удалялись. Pre-existing PROGRESS diff сохраняется отдельно.

## Ограничения

Измерена локальная idle DB load, не production SLA. CPU JWT validation остаётся
зависимым от числа credentials; несколько процессов имеют отдельные dispatchers.
При большом числе пакетов/медленной БД live revoke задерживается до очередной
проверки; переподключение требует REST snapshot, bounded hints не стали durable
replay всех CRUD. Throughput worker/outbox из остальной части аудита этим блоком
не исправлялся. GitHub Actions не заменяют локальные результаты: прежняя облачная
startup failure из-за account billing остаётся отдельной настройкой владельца;
платежи/лимиты/подписки не менялись.
