# UstaDesk — права ожидающих складских записей и приёмки

25.10.2026, baseline34b9f45. Продолжение POT-001 после финансового исправления:
подтверждены и исправлены гонки POST inventory, suppliers, stock-movements и repairs
(intake). Reservations/assigned-technician и journal mutations не объявляются
исправленными этим scope и остаются отдельными review targets.

## Причина и доказательство

Все пять проверенных операций проверяли administrator grant до ожидания:
создание позиции, поставщика, приход, корректировка и приёмка. Stock/intake
блокировались на явном Organization FOR UPDATE. Catalog/supplier inserts без
такого явного lock тоже ждали ту же строку через foreign-key lock check. После
committed owner downgrade/deactivation или logout они могли сохранить изменения.

tests/integration/stock-intake-access-race.test.js использует собственную additive
schema, реальные HTTP owner mutation/login/logout и независимые PostgreSQL
connections. Барьер приостанавливает owner transaction после настоящего member
UPDATE, сохраняя Organization lock. pg_stat_activity и pg_blocking_pids подтверждают
реальный Lock wait именно помеченного connection ожидающей операции. После owner
commit сравниваются HTTP outcome и реальные business rows, не текст об успехе.
Auth/SQL/transaction не мокируются, существующие данные не удаляются.

Корректный baseline: **23 negative cases fail**,2 valid-grant cases pass. Вместо
403/401 получались201, новые catalog/order/ledger rows, изменённые stock quantity/
carrying value или counter/history/audit. Denied receipt replay возвращал прежний
успех, даже если нового эффекта не было. Сохраняются baseline-isolated-identities
JSON/logs. Первоначальный вариант fixture повторял login одним email и после
10 попыток получал429: эти failures не считались доказательствами дефектов.

Fixture теперь создаёт свежих синтетических users/members с реальным Argon2 hash
из зарегистрированной тестовой учётной записи и выполняет настоящий HTTP login.
Не менялись login quota, limiter, роли или production policy. Все адреса синтетические
на example.test; hash остаётся только в памяти/локальной тестовой БД.

## Исправление

- Inventory catalog/supplier creation теперь сериализуются через Organization
  lock, как owner policy и stock/intake writes. Private supplier lookup идёт после
  актуальной проверки, а не перед ней.
- После lock каждый путь использует настоящий transaction-bound auth, проверяет
  session/active membership, OWNER/ADMINISTRATOR и первоначальный tenant/actor.
  Старый grant не кэшируется. Existing inventoryAccess/repair scope расширены
  expected-scope проверкой; отдельный параллельный authorization service не добавлен.
- Root transactions явно ReadCommitted, включая connection с другим default.
  Проверка идёт до private lookup, replay, stock balance/ledger, counter или intake.
- Committed downgrade →403/FORBIDDEN; inactive/revoked session →401/UNAUTHORIZED.
  После последней authorization check session revoke не отменяет уже допущенную
  короткую транзакцию. Role mutations используют ту же Organization serialization.

Схемы, SQL migrations, decimal arithmetic, append-only corrections, tenant SKU,
keys/fingerprints, UTC numbering и atomic intake/history/audit сохранены. Read
policy каталога для TECHNICIAN прежняя; резервирование не получило blanket admin
restriction. Новых wire fields/error codes нет; четыре OpenAPI descriptions уточнены.
Архитектурное решение/lock tradeoff: ADR-053.

## Регрессии и gates

25 новых cases: downgrade/deactivation/logout для пяти видов операции (15),
RepeatableRead default для четырёх root transaction paths (4), queued same-key
replay (2), missing private reference (2), valid queued receipt/intake (2).
Snapshots проверяют catalog rows, quantity/reserved/value/ledger, requestId/counter/
history/audit. Positive cases проверяют точные1212 тиын/12 единиц и ровно один новый
order/history/audit с единственным увеличением номера. Test connections закрываются
после каждого case, их session settings не распространяются на другие запросы.

- **504/504 Vitest pass**,0 failed/pending, exit0; все25 новых cases pass.
- Focused intake/stock/reservation suites **39/39 pass**; прежние task assertions
  не удалялись. Итоговый full run выполнен после упорядочивания fixture cleanup.
- **208/208 automation tests**, mock commit/push/recovery включены, exit0.
- ESLint, Prisma validate/generate, npm ls --all, critical audit gate, Android export
  и portal build: exit0. bash -n и git diff --check проверяются перед публикацией.
- Full dependency inventory остаётся5 High/0 Critical; vendor Zod3/node-forge и
  прежний PostgreSQL SIGSEGV этим изменением не закрыты. DB server/config/volumes
  не менялись. Native/device/production и внешние adapters не проверялись заново.

Raw evidence: `.codex-progress/tmp/stock-intake-access-20261025-5lkk8wqj/`.
Public summary: evidence/stock-intake-access-race.json. Только dedicated loopback
test DB/owned Mailpit; credentials, snapshots и raw logs остаются ignored. Исходные
runner journals/evidence и pre-existing PROGRESS diff сохраняются побайтно. Trusted
publisher после gates/scanners публикует только source/test/docs whitelist и
проверяет точный SHA remote; mock tests не изменяют настоящий GitHub.
