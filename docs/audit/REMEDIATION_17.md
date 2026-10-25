# UstaDesk — отзыв доступа у ожидающих финансовых записей

25.10.2026, baseline28f1aa7. POT-001 подтверждён и исправлен для POST payments,
refunds и discounts. Это self-review с реальными регрессиями, не доказательство
отсутствия аналогичных гонок в остальных mutation modules.

## Причина и воспроизведение

Payment service проверял JWT/session/membership/role до входа в транзакцию. Затем
запрос мог ждать Organization или Repair lock и продолжить со старым разрешением.
Owner updateMember уже сериализует смену роли/активности через Organization lock,
но payment не перечитывал доступ после завершившегося изменения.

Новые tests/integration/financial-access-race.test.js используют отдельную additive
schema, настоящее Express API и независимые PostgreSQL connections. Реальный owner
HTTP update выполняется внутри transaction; Prisma query barrier останавливает его
после настоящего UPDATE, сохраняя Organization lock. Финансовый HTTP-запрос читает
ещё прежние committed права и встаёт в очередь. pg_stat_activity и pg_blocking_pids
проверяют Lock wait именно его connection, помеченного уникальным application_name.
После commit owner transaction запрос продолжает работу. Auth/SQL не мокируются.

На исходном коде шесть отрицательных cases завершались201 и сохраняли по одной
ledger/audit строке вместо ожидаемых403/401 и нуля: PAYMENT/REFUND/DISCOUNT при
понижении ADMINISTRATOR→TECHNICIAN, деактивация и logout во время ожидания обоих
типов блокировок. Положительный receipt/replay case проходил. Failed evidence
baseline и baseline-persisted сохранены; синтетические записи не удалялись.

Проверка только после Repair lock устранила записи, но для refund с отсутствующим
paymentId всё ещё возвращала404 вместо403 уже пониженному сотруднику: private
lookup выполнялся раньше актуальной policy. Дополнительный negative case это
обнаружил. Проверка только после Organization также недостаточна: logout может
завершиться во время следующего Repair lock wait.

## Исправление

Сохранены общий Organization→Repair lock order, ledger schema, actor-bound
fingerprint/idempotency, atomic audit и transaction composition при rollback.
createAuthService привязан к реальному transaction client и повторно проверяет
JWT, persisted session, active membership, роль и исходный tenant/actor:

1. После Organization lock, до private refund payment lookup.
2. После Repair lock, до получения прежней квитанции или новой ledger записи.

Committed downgrade даёт403/FORBIDDEN; inactive/revoked session —401/UNAUTHORIZED,
без новых ledger/audit effects. Не возвращается ранее сохранённый receipt без
актуального доступа. Уже проведённая запись сохраняется, а после восстановления
прав authorized same-key replay возвращает ту же запись без дубля.

## Изоляция и граница гарантии

Read повторно не обязательно означает свежий read: connection с default
Repeatable Read воспроизвёл201 даже с двумя rechecks. Snapshot уже возник перед
lock wait. Этот candidate также отвергнут. Root financial transactions явно
используют ReadCommitted. При внутренней композиции service проверяет текущую
изоляцию и отвергает RepeatableRead/Serializable до locks/writes; такая ошибка
программирования не превращается в фиктивную успешную запись. Существующая
ReadCommitted composition/rollback проверка проходит. Server/global GUC не менялись;
тест default isolation меняет только собственный connection перед его закрытием.

Первый вариант composition fixture не задавал обязательный reason и отклонялся
по неверной причине; fixture исправлен, valid-input baseline подтвердил прежний
успешный commit, после чего добавлен isolation guard. Failed attempts сохранены.

Последняя live authorization check разрешает короткую locked transaction.
Role changes используют тот же Organization lock; session revoke не использует
его. Если отзыв сессии произошёл **после** последней проверки, уже разрешённая
транзакция может завершиться: asynchronous cancellation/rollback не обещается.
Это ADR-052. Проверки списков/summary и другие mutation modules не расширялись.
API schemas/status codes прежние; три OpenAPI descriptions уточняют правило.

## Область регрессий

Одиннадцать новых cases: три вида записи после downgrade; деактивация; logout на
Organization и Repair wait; missing refund ID policy; authorized receipt/replay;
connection default RepeatableRead; отказ композиции при RepeatableRead/Serializable.
Сохранены task-06-03 concurrency/refund limits/rollback/exact money и task-09-02
tenant/RBAC/forged input. Нет ослабления прежних assertions или production limiter.

Raw evidence: `.codex-progress/tmp/financial-access-20261025-031h1h0b/`.
Синтетические данные, runtime ENV и raw logs остаются ignored. Финансовые операции
в тестах — локальный учёт; банк/Kaspi/production/external mail не вызываются.
Только owned Mailpit используется для host suites; исходные Compose services и
volumes не меняются. Ни оригинальные runner journals/evidence, ни PROGRESS не
переписываются. Git publication — через trusted publisher после gates и scanner.


## Итоговые gates

- **479/479 Vitest**,0 failed/pending, exit0; все11 новых cases pass.
  Предыдущая iteration476/476 также сохранена; финальный full run повторён после
  добавления isolation guard. Focused payment/isolation suites19/19 pass.
- **208/208 automation tests**, включая mock remote commit/push/recovery; exit0.
- Финальный ESLint и git whitespace: exit0. Prisma validate/generate, npm ls --all,
  critical audit gate, Android export и portal build: exit0. Builds выполнены на
  неизменённых mobile/portal/shared sources; позднее менялся только server isolation
  guard и его tests/docs, после чего повторены full Vitest и lint.
- Dependency inventory по-прежнему5 High/0 Critical; CLI Zod3/node-forge не закрыты.
- Исходные2034 runner records и pre-existing PROGRESS diff побайтно сохранены.
  Public summary: evidence/financial-access-race.json. Native/emulator/device,
  внешняя доставка и production этим server-only изменением не проверялись.
