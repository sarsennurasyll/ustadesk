# UstaDesk — transaction auth и назначение мастера при резервах

25.10.2026, baselineca0c14e. Scope: reserve/consume/release в inventory/reservations,
сохранение assigned-technician policy и корректного завершения при ограниченном
пуле/смене назначения. Journal lock helper остаётся отдельным follow-up.

## Установленные причины

1. scope выполнял authenticate через root Prisma client, уже удерживая interactive
   transaction. При connection_limit1 root auth ждал единственный занятый connection;
   после истечения transaction следующий findFirst выдавал **P2028/HTTP500**.
   Реальный valid RESERVE case занял около5.3s; CONSUME/RELEASE дали тот же500.
   Увеличение пула/таймаутов скрывает зависимость, а не устраняет её.
2. Connection default RepeatableRead сохранял snapshot перед ожиданием Repair
   lock. Реальная owner HTTP assignment меняла строку в это время. FOR UPDATE
   выдавал **P2010/SQL40001/HTTP500**. Балансы/operations/audit не менялись: это
   serialization failure с rollback, **не доказанный unauthorized commit**.
   Аналогичный queued receipt replay также давал500.
3. При уже завершённом logout поиск отсутствующей CONSUME/RELEASE reservation
   выполнялся до новой auth check и возвращал404 вместо401.

Корректный полный baseline для первых17 cases:11 failed,6 passed. Для уточнения
error codes отдельно выполнены только два выбранных diagnostic cases с verbose
reporter;15 остальных в том диагностическом запуске не выполнялись. Он не выдаётся
за обязательный full gate. Query extension записывает только operation/code/DB code
и всегда rethrows настоящий error; SQL/auth/transaction не мокируются. Code data
не содержит bearer/password/SQL parameter values. Raw logs остаются ignored.

## Исправление

Локальный authenticate helper использует createAuthService, привязанный к переданному
transaction client. После Organization lock он заново проверяет live session,
active membership и исходный tenant/actor **до** private reservation lookup.
После Repair lock scope повторяет auth и текущий assigned-order lookup перед
idempotent replay/write. Root mutate transaction явно выбирает ReadCommitted.

При снятии назначения во время ожидания TECHNICIAN получает404 с неизменным
stock/reservation/operation/audit состоянием, даже для сохранённого receipt. Logout
до последней проверки даёт401, включая missing reservation ID. Назначенный мастер
по-прежнему может выполнять все три операции, в том числе после downgrade
ADMINISTRATOR→TECHNICIAN. Нет blanket administrator-only restriction.

Сохранены Organization→Repair order, carrying value/rounding, terminal-state
checks, last-part concurrency, idempotency и atomic ledger/audit. Нет schema/
migration, pool-size, timeout, limiter или server/global DB setting changes.
Поздний session revoke после final admission не отменяет уже допущенную транзакцию.
Это ADR-054; существующий list contract не менялся. Три OpenAPI descriptions
уточняют текущие401/404 и live replay policy, wire fields/error codes прежние.

## Доказательства и regression scope

tests/integration/reservation-access-race.test.js содержит20 actual HTTP/DB cases:

- Три valid action/replay сценария с **одним** физическим connection; точные
  quantity/reserved/value и единичные operation/audit effects.
- Три unassignment race и три receipt replay при snapshot connection default;
  owner assignment — настоящий HTTP update под Repair lock.
- Три logout во время Organization wait и три logout во время Repair wait.
  Последние используют настоящий owner work insert как holder, без подмены SQL.
- Два missing reservation ID после logout; три valid assigned-technician action
  после downgrade с administrator, включая authorised same-key replay.

Каждый case имеет отдельного синтетического сотрудника с реальным HTTP login и
существующим test-only Argon2 hash; login quota не ослабляется. Suite использует
отдельную additive schema. Инициализация всех физических pool connections
подтверждает distinct pg_backend_pid, задаёт только их собственные session labels/
defaults; pg_stat_activity/pg_blocking_pids доказывают точный actual wait. Состояние
сравнивается по реальным таблицам. Query errors после исправления обязаны быть
пустыми: mapping скрытого SQL failure в404 не прошёл бы regression.

Owned clients закрываются после case. Test data/schemas сохраняются, без reset,
delete или volume cleanup. Старые acceptance/concurrency/refund/rollback tests
не заменены. Перед full suite Prisma generate выполняется отдельно, без гонки
с test imports. Raw evidence: `.codex-progress/tmp/reservation-access-20261025-3uvfvsyq/`.
Public summary: evidence/reservation-access-race.json. Runner journals/snapshots и
pre-existing PROGRESS diff сохраняются; публикация — через trusted publisher.


## Итоговые gates

- **524/524 Vitest pass**,0 failed/pending, exit0; все20 новых cases pass.
- Focused reservations/stage-06 **45/45 pass**. Прежние assertions не удалены.
- **208/208 automation tests**, включая mock commit/push/recovery, exit0.
- ESLint, Prisma validate/generate, npm ls --all, critical audit gate, Android
  export и portal build: exit0. bash -n и git diff --check перед публикацией.
- Dependency inventory остаётся5 High/0 Critical; vendor findings и прежний
  PostgreSQL SIGSEGV не закрыты. Сервисы/volumes/глобальные settings не менялись.
- Исходные2034 runner records и PROGRESS diff побайтно сохранены. Native/device/
  production/external delivery не проверялись заново; mobile/shared sources прежние.
