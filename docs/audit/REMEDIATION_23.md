# UstaDesk — транзакционная авторизация диагностики, смет и согласований

25.10.2026, baseline17b885fc310cdc80ea9f78fcb378efb9cdbf638c. Scope: private
create/history в diagnostics/estimates/approvals, approval revoke и конкурентные
explicit customer decisions. Миграции, форматы API и UI не переписываются.

## Подтверждённые дефекты

1. Private access запускался внутри interactive transaction, но auth service
   использовал корневой Prisma client. При pool1 auth ждал то же занятое
   соединение; истекшая транзакция давала **P2028/HTTP500**. Это касалось
   четырёх staff writes, трёх histories и корректного отказа foreign tenant.
2. Approval revoke проверял session/admin до Repair lock и больше не проверял.
   Logout, deactivation или downgrade во время ожидания не мешали revoke/audit.
   Verbose diagnostic реально сохранил revokedAt и1 audit после logout.
   Возврат уже revoked challenge также проходил с отозванной сессией; это replay
   без нового эффекта, а не ещё один unauthorized mutation.
3. Root writes наследовали connection isolation. Snapshot после изменения
   assignment/status давал **P2010/database40001/HTTP500** на Repair lock.
   Snapshot decision/revoke читал старый CustomerApproval и давал **P2034/500**
   при UPDATE: даже точный повтор customer decision не возвращал receipt.
   Это rollback/availability defects; не выдавать их за сохранённое согласие
   после отзыва или дублирование audit/outbox.

Полный baseline41 cases: **26 fail,15 pass**,0 pending. Четырнадцать failures —
pool1, три — новый unauthorized revoke, один — revoked-session revoke replay,
пять — snapshot assignment/status, три — snapshot decision/revoke/retry.
Обычные post-lock session/role checks create/issue уже работали и сохранены.
Diagnostic выбирал4 failing cases и не выполнял остальные37; это объясняющий
run, а не full gate. Baseline и final обязательные suites выполняют все cases.

## Исправление и границы

Access helpers теперь создают auth service на переданном transaction client,
включая private history. После lock сверяется исходный user/member/tenant; роль
читается заново. Assigned TECHNICIAN сохраняет разрешение на diagnosis/estimate,
unassigned получает404; issue/revoke остаются OWNER/ADMINISTRATOR. Revoke после
Repair lock проверяет live scope до ALREADY_DECIDED, idempotent receipt или записи,
а audit ссылается на подтверждённого actor. Нет дополнительного auth pool slot.

Пять root writes явно ReadCommitted: Diagnostic.create, Estimate.create,
Approval.issue/revoke/decide. Это даёт актуальный404 при unassignment,409 при
недопустимом статусе/решении/отзыве или исходный200 receipt точного повтора.
History и public view остаются RepeatableRead. Существующие locks сохранены:
create/issue Organization→Repair; revoke/decide только Repair. Нет новых locks,
таймаутов, размера пула, global DB settings или слепых serialization retries.
Смена isolation не скрывает SQL error: новые assertions требуют пустой recorder.

Public proof по-прежнему отдельный capability header с explicit confirmed/version/
requestId, не staff session. GET не меняет решение. Decimal/BigInt расчёт,
immutable versions, expiry, idempotency fingerprint, atomic audit/outbox, no
external delivery и wire projection прежние. Поздний revoke после final admission
не отменяет уже допущенную короткую транзакцию. Решение ADR-058.

## Регрессионные проверки

`tests/integration/diagnosis-approval-access-race.test.js`:41 real HTTP/PG cases.

- Четыре разрешённых writes с exact replay и три histories на pool1.
- Те же четыре foreign writes/три foreign histories:404 без SQL errors/effects.
- Четыре writes после logout/deactivation/unassigned-admin downgrade (12).
- Assigned technician остаётся разрешён после downgrade для двух операций.
- Snapshot unassignment (2), current status conflict (3), revoked replay (4).
- Snapshot revoke после customer decision, customer decision после revoke и
  exact concurrent decision replay (3), public read-only/decision/retry pool1 (1).

Fixtures — fresh additive schema только dedicated loopback ustadesk_test,
синтетические example.test аккаунты с настоящим login. Client pool settings
задаются только отдельным тестовым соединениям. Barriers задерживают настоящий
SQL владельца/клиента; pg_stat_activity/pg_blocking_pids подтверждают точный wait.
Recorder сохраняет query/code и rethrows ошибки. Проверяются stored rows,
assignment/status, counts версий/позиций, approval decision/revokedAt, audit и
recipient outbox cardinality. Никаких mocked auth/DB, fake success receipts,
очистки схем/данных или ослабления старых tests нет.

Raw evidence: `.codex-progress/tmp/diagnosis-approval-access-20261025-1gyqvbjx/`.
Public summary: `evidence/diagnosis-approval-access-race.json`. Raw logs и synthetic
capabilities остаются ignored. Original2034 runner records/transaction journals/
evidence, старый PROGRESS diff и authorship attestation сохраняются.

## Ограничения

Другие module helpers требуют отдельной проверки. Vendor Zod3/node-forge High,
исторический PostgreSQL SIGSEGV и предыдущий supervisor EPERM не объявляются
исправленными. Protected automation/tests не меняются. Нет новой native/device/
production проверки, внешних писем/уведомлений, изменения статусов задач runner
или запуска ночной разработки. Trusted publisher сканирует content/history/
Gitleaks, использует новый audit journal и подтверждает точный SHA remote.

## Фактические gates

- **659/659 Vitest pass**,0 failed/pending; все41 новых cases pass.
- Focused new suite + task05-01/05-02/05-03: **55/55 pass**,0 pending.
- **208/208 automation tests pass**, mock commit/push/recovery сохранены.
- Prisma generate/validate, ESLint max-warnings0, npm ls --all, npm audit
  --audit-level=critical, Android Expo export и Vite portal build: exit0.
- bash -n auto-codex.sh и git diff --check: exit0.
- Dependency inventory:5 High/0 Critical; vendor findings не скрыты.

Команды: node node_modules/vitest/vitest.mjs run с JSON reporter; focused run
передаёт tests/integration/diagnosis-approval-access-race.test.js и три task files
выше. Automation: python3 -B -m unittest discover -s scripts/automation
-p 'test_*.py' -v. ENV предоставлен runner, credentials не выводятся. Raw result
JSON содержит фактические args/exit и ссылки на логи. Test harness применяет
additive migrations в fresh schema, старые данные не удаляются.
