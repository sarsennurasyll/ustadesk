# UstaDesk — session proof после ожидания Organization lock

25.10.2026, baseline32f92fe. Scope: ownerMutation в organizations и authenticated
existing-account invitation accept. Existing roles/OWNER protection, source versus
destination semantics и anonymous onboarding сохранены.

## Причина и доказательство

ownerMutation перечитывал active OWNER membership после Organization lock, но
не проверял сессию снова. Logout, source-organization switch или persisted session
expiry во время ожидания не мешали settings/member/invitation effects. Прежняя
OWNER membership оставалась активной, поэтому проверка только member была недостаточна.
В accept кэшированная identity существующего recipient также использовалась после
destination lock, позволяя расходовать token и создавать membership с отозванной
сессией. Причина не в JWT role claims: они не используются.

Корректный baseline30 cases: **23 fail,7 pass**. Owner queued writes возвращали
200/201 и меняли locale, target role/active/session state, приглашения и локальную
доставку Mailpit. Existing-account accept возвращал200 с consumed token и одной
новой destination membership после logout/switch/expiry. Snapshot SETTINGS case
отличался: ORM update получал **P2034/HTTP500**, rollback без нового эффекта. Нельзя
объявлять все23 failures успешными unauthorized commits.

Первый draft fixture не передавал обязательные locale/timeZone в settings PATCH,
получал400 и не доходил до barrier. Он исправлен под существующую strict schema;
production schema не ослаблялась. Этот failed attempt не считается доказательством
гонки. Отдельный verbose diagnostic4 cases подтверждает persisted token/membership
effects и P2034;26 других в этом диагностическом run не выполнялись. Полный
corrected baseline и финальные обязательные suites не имели skips.

## Исправление

scoped умеет использовать transaction-bound authenticator и сверять original
user/member/tenant. ownerMutation после lock заново проверяет active session и
OWNER, до operation callback/SMTP. Callback использует подтверждённую membership.
Logout/switch/expiry до этой admission point дают401 без business effects.

Authenticated accept после destination lock reauthenticates оригинальный source
context и проверяет matching recipient email **до** token consumption. Source
organization может отличаться от destination: target membership именно создаётся
по приглашению и заранее не требуется. Anonymous new account сохраняет отдельный
token/name/password proof; duplicate-email и one-use conditional update не обходятся.

Оба root transaction paths явно ReadCommitted. При snapshot default повторный
SELECT может читать прежнюю session state; одной привязки auth к tx недостаточно.
Late revoke после final admission не отменяет уже допущенную короткую транзакцию.
Нет новых fields/error codes, миграций, pool/timeout/limiter или global DB settings.
Role/OWNER/creator-active/expiry checks и atomic token+membership сохраняются.
Решение: ADR-056; пять OpenAPI operation descriptions уточнены.

## Regression scope

tests/integration/organization-session-race.test.js —31 actual HTTP/DB/Mailpit cases:

- Settings, member role, member disable, invite и revoke при queued logout/switch/
  session expiry (15), snapshot logout (5), valid single-connection operation (5).
- Existing-account accept при queued logout/switch/expiry и snapshot logout (4).
- Single-connection existing-account acceptance из другой source organization и
  anonymous new-account acceptance (2); token replay не создаёт дубля membership.

Suite имеет отдельную additive schema, owner sessions создаются реальным register/
login. Target employee seed использует test-only Argon2 hash и настоящий login.
Каждый account синтетический/example.test, quota не меняется. Target lock holder
— настоящая owner settings transaction с barrier после UPDATE; точный writer wait
подтверждён pg_stat_activity/pg_blocking_pids. Callback выполняет настоящий logout/
switch либо меняет expiry только собственного seeded session row.

Проверяются persisted business states, target live sessions, token consumption/
membership и реальная Mailpit message count. Denied invitation creation не даёт
ни row, ни письма; denied accept оставляет token unused и membership отсутствующей.
Query errors после fix обязаны быть пустыми, а не скрытыми под401. Моки auth/DB/
SMTP, удаление данных или фиктивные receipts не используются. Исходные suites и
assertions сохранены; дополнительный snapshot accept case добавлен после baseline.

## Фактические gates

- **577/577 Vitest pass**,0 failed/pending, exit0; все31 новых cases pass.
- Focused organization/session suites **47/47 pass**; прежние task-02-02/02-03
  role/foreign/concurrency/onboarding checks сохранены.
- **208/208 automation tests pass**, включая mock Git commit/push/recovery.
- ESLint, Prisma validate/generate, npm ls --all, critical audit gate, Android
  export и portal build: exit0. bash -n и git whitespace проверяются перед публикацией.
- Dependency inventory5 High/0 Critical, vendor Zod3/node-forge и PostgreSQL SIGSEGV
  остаются открытыми. Предыдущий supervisor EPERM (REMEDIATION_20) не воспроизвёлся
  в этом full run, но не объявляется исправленным; protected runner/tests прежние.

Raw evidence: `.codex-progress/tmp/organization-session-access-20261025-lumidb1d/`.
Public summary: evidence/organization-session-race.json. Token/credentials/PII-like
synthetic snapshots и raw logs остаются ignored. Только dedicated loopback test DB
и owned Mailpit; нет внешних писем/production/native/device validation. Schemas/data
сохраняются, original runner journals/evidence и pre-existing PROGRESS diff не
переписываются. Trusted publisher проверяет gates/content/history/Gitleaks и SHA remote.
