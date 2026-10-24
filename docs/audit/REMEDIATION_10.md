# UstaDesk — очередь уведомлений и безопасная остановка

Дата: 2026-10-24. Продолжение capacity-проверки POT-002, baseline 8b7e58e.
Изменён только цикл существующего notification worker и локальная test configuration;
claims, SQL leases, domain producers, migrations, adapters и wire schemas сохранены.
Runner, Skills, 36 task journals и authorship migration не изменялись.

## Воспроизведённые причины

`startNotificationWorker` после каждого inbox/channel цикла безусловно ждал 250ms,
включая непустую очередь готовых событий. На локальной dedicated PostgreSQL
100 committed jobs потребовали 28.45s — около 3.52 inbox receipts/сек. Новый
behavioral test с backlog24 не смог дождаться всех receipts за 3s на baseline.

Дополнительно stop устанавливал флаг только для следующего timer: текущий async
цикл после scan всё ещё мог захватить inbox, а после inbox — новый channel.
Два real-reader barriers воспроизвели обе ситуации: stop уже запрошен, но
следующая pending запись становилась обработанной. Все три регрессии сначала
упали; idle, concurrent consumers и persisted-backoff cases на baseline прошли.

## Минимальное исправление

После успешного продвижения inbox или channel ставится timer0: следующий цикл
уступает event loop, затем обрабатывает не более одного inbox и одного channel.
Idle/error cycle по-прежнему ждёт 250ms. Циклы не перекрываются; дополнительной
параллельной отправки нет. Terminal/SKIPPED/UNCONFIGURED или записанный channel
RETRY считаются продвижением, но SQL availableAt по-прежнему исключает ранний
повтор и ограничивает пять attempts. Lease token/expiry и SKIP LOCKED сохранены.

Stop checkpoints стоят после scan и inbox await, перед следующим захватом.
Уже выполняющийся scan/claim/delivery завершается и await stop дожидается его;
новые inbox/channel после обнаруженного stop не захватываются. Это не отмена
уже начатого SMTP и не exactly-once доставка. Существующие fencing/crash recovery
и уникальный inbox receipt остаются источником истины.

## Локальный замер до/после

Одинаковые isolated schemas, recipients и settings; эквивалентные новые immutable
events. After добавляет новые records, не сбрасывает прежние terminal states.
Channels выключены только в benchmark; реальные Mailpit/push states проверены
отдельным integration test. Clock/Prisma/PostgreSQL настоящие.

| Backlog | Drain до → после, ms | Inbox receipts/sec до → после |
|---|---:|---:|
| 1 | 57.16 → 73.05 | 17.50 → 13.69 |
| 25 | 7000.18 → 418.97 | 3.57 → 59.67 |
| 100 | 28446.63 → 1109.29 | 3.52 → 90.15 |

Для100 p95 terminal-write observation: 27012.13 → 1036.33ms. Эта точка внутри
транзакции; drain отдельно проверяет committed receipts. Один cold job быстрее
не стал; cache/connection/планирование дают вариацию. SQL count почти тот же
(1808 → 1813 для100); убрана искусственная пауза, а не стоимость каждого SQL.
При backlog нагрузка БД за секунду выше, но один цикл последователен и уступает
event loop. Это локальный workload, без production throughput обещаний.

Сводка: [evidence/notification-worker.json](evidence/notification-worker.json).
Claim query не изменён; сохранён EXPLAIN plan-only для существующего SKIP LOCKED
SELECT. ANALYZE не запускался, чтобы не исполнять locking read ради плана.
Индексы/схема по этому замеру не менялись.

## Регрессии и итоговые gates

- **8 новых real PostgreSQL tests**: backlog drain; idle без spin/SQL после stop;
  два независимых consumers и две организации с unique receipts/attempts;
  persisted retry availableAt; stop после in-flight inbox и во время scan;
  fairness inbox/email с реальным Mailpit и честным Expo UNCONFIGURED;
  настоящий PostgreSQL CHECK fault, rollback receipt/backoff без starvation.
- Каждый worker test получает отдельную test_run schema с настоящими migrations:
  worker не может захватить jobs параллельных прежних suites. Схемы/история не
  удаляются. Barriers останавливают реальный reader, не подменяют результаты.
- Focused suites: **35/35 passed**. Полный suite: **430/430 passed** при2 workers;
  assertions, существующие test timeout и include tasks/acceptance сохранены.
- Первый full run с прежним неограниченным параллелизмом дал428 pass/2 timeout5s
  в прежних invitation/deadline tests. Ограничение Vitest maxWorkers2 учитывает
  одновременные Argon2/isolated migrations на локальном Mac. Конкурентные Promise.all
  сценарии внутри tests не сериализованы; повторный обычный default run с этой
  конфигурацией также дал430/430 pass, exit0. Таймауты не повышались, tests не
  пропускались.
- ESLint, Prisma validate, npm ls --all, npm audit --audit-level=critical,
  Android Expo export и portal Vite build: exit0. Остаток npm прежний:
  3 moderate/5 high/0 critical; dependency risk этим блоком не закрыт.
- bash -n auto-codex.sh и Git diff --check: exit0. Перед commit/push доверенный
  Git-механизм проверяет tree/content policy, Gitleaks и outgoing history.

Evidence: `.codex-progress/tmp/notification-worker-20261024-rn773ov1/`.
Команды benchmark: [tests/performance/README.md](../../tests/performance/README.md).
ENV, SQL/session fixtures, raw logs и builds остаются ignored. Email tests идут
в отдельный owned Mailpit, существующие контейнеры/volumes и данные не удалялись.
Прежний PROGRESS diff исключён из commit. Сохранение/публикация используют отдельный
audit journal и прежний trusted publisher, без переписывания task transactions.

## Оставшиеся ограничения

POT-002 исправлен частично: per-job idle delay устранён. Minute scheduled scan
всё ещё обходит tenants/items под Organization lock и может задержать очередь;
его большой backlog/lock wait остаётся следующим отдельным измерением.
Медленный SMTP всё ещё задерживает последовательный цикл; at-least-once и crash
после Mailpit acceptance допускают повтор письма. Native/device/production и
реальная внешняя отправка здесь не проверялись. GitHub billing/Actions startup
остаются отдельной настройкой; эти результаты получены локально.
