# UstaDesk — свежие права CRM и сохранность истории устройства

25.10.2026, baseline f3ed401159ba6f94fc436aed8415c747956cfb5c. Scope:
POST/PATCH/DELETE customers/devices, повтор архива и смена клиента устройства.
Существующая авторизация/модели/миграции/mobile не переписываются.

## Причина и воспроизведение

Оба CRM service проверяли session и роль перед transaction, затем ждали
Organization lock и использовали прежний organizationId без повторной проверки.
Committed downgrade, logout или deactivation во время ожидания не препятствовали
созданию, изменению или архивированию записи. Возврат прежнего архива также
проходил по отозванному доступу; отсутствующие references раскрывали404 вместо403.

Baseline всех41 новых cases: **33 fail,8 pass**,0 pending. Из33 failures24
относятся к stale-grant writes (три invalidation modes по6 и snapshot downgrade6),
2 к возврату архива без новой записи,5 к приоритету проверки missing references,
2 к исторической device reassignment. Поэтому все33 нельзя называть новыми
unauthorized commits. Позитивные контролы сохранены, expectations не ослаблялись.

Отдельно Device.customerId можно менять до первого ремонта, однако после intake
существующий composite RepairOrder→Device FK запрещает такой UPDATE. Реальный
verbose diagnostic показал **P2003/HTTP500**, не доменную ошибку. Удалять FK или
переписывать customerId исторических ремонтов ради смены клиента небезопасно.

## Исправление

Private scope принимает transaction-bound authenticator и ожидаемый исходный
user/member/tenant. После Organization lock и до private lookup/replay/write
проверяются текущая session, active membership и OWNER/ADMINISTRATOR. Обе root
write transactions явно ReadCommitted, даже при snapshot connection default.
Повторный SELECT в RepeatableRead мог бы сохранить прежний grant; проверка через
root client также зависела бы от второго соединения. List snapshots и public
response projections не меняются. Logout/deactivation дают401, downgrade403;
отзыв после final admission не отменяет уже допущенную транзакцию.

При изменении customerId Device service проверяет наличие RepairOrder и отвечает
409 DEVICE_HAS_REPAIRS до UPDATE. Metadata с прежним клиентом и pre-history
transfer остаются допустимыми. Общий Organization lock с repair intake делает
результат определённым: intake-first →409 без изменения истории, transfer-first
→ старый intake404 без создания заказа. Composite FK, customer archive policy
и device archive policy сохраняются. Миграций/данных/limiter/pool settings нет.
Mobile сохраняет existing localized crmSaveError; отдельного transfer UI нет.
OpenAPI шести операций и device conflict contract обновлены, решение ADR-057.

## Регрессии

`tests/integration/crm-mutation-access-race.test.js` —41 actual HTTP/PostgreSQL cases:

- Все6 writes после downgrade/logout/deactivation (18), snapshot downgrade (6).
- Повтор архива после downgrade (2), private missing reference после downgrade (5).
- Разрешённые операции с одним соединением, archive retry и linked history (6).
- Исторический transfer conflict, обычное metadata update, обе очередности
  intake/transfer (4).

Fixtures используют fresh additive schema на dedicated loopback ustadesk_test,
синтетические example.test accounts и настоящий login. Argon2 hash берётся только
у собственного synthetic fixture. Настоящая owner mutation удерживает Organization
lock; pg_stat_activity/pg_blocking_pids подтверждают ожидание точного writer.
Query barrier лишь задерживает настоящий SQL, recorder записывает и rethrows
ошибки. Проверяются HTTP code, persisted rows/relations/repair counts, неизменность
данных при отказе и отсутствие скрытых SQL errors. Нет mocks auth/DB, cleanup SQL,
фиктивных receipts или исключения прежних task/stage suites.

Raw evidence: `.codex-progress/tmp/crm-mutation-access-20261025-7b0x1kjc/`.
Диагностический run выбирал1 historical-transfer case и не выполнял остальные40;
он не является full gate. Baseline и обязательные final suites выполняют все cases.
Public summary: `evidence/crm-mutation-access-race.json`.

## Ограничения

Другие module helpers требуют отдельной проверки. Vendor Zod3/node-forge High
и исторический PostgreSQL SIGSEGV остаются открытыми. Предыдущий runner supervisor
EPERM не объявляется исправленным, protected automation/tests сохранены. Нет
новых native/device/emulator/production checks или внешней отправки. Original2034
runner records, transaction journals/evidence и прежний PROGRESS diff сохраняются.

## Фактические проверки

- **618/618 Vitest pass**,0 failed/pending, exit0;41 новых cases pass.
- Focused CRM + task03-01/03-02/04-01: **54/54 pass**,0 pending.
- **208/208 automation tests pass**, mock Git commit/push/recovery сохранены.
- Prisma generate/validate, ESLint с max-warnings0, npm ls --all, npm audit
  --audit-level=critical, Android Expo export и Vite portal build: exit0.
- bash -n auto-codex.sh и git diff --check: exit0. Audit5 High/0 Critical,
  vendor findings не скрыты и не объявлены исправленными. Supervisor EPERM
  в этом full run не воспроизвёлся; прежний failed run не удалён.

Команды: node node_modules/vitest/vitest.mjs run (JSON reporter); focused run
добавляет tests/integration/crm-mutation-access-race.test.js и три task files выше.
Automation: python3 -B -m unittest discover -s scripts/automation -p 'test_*.py' -v.
ENV берётся из runner, вывод credentials запрещён. Полные args/exit/JSON/logs —
в ignored evidence directory. Миграции применяются штатным additive test harness.
Trusted publisher использует отдельный audit journal, проверяет content/history/
Gitleaks и точный SHA remote; прежние task transactions не переписываются.
