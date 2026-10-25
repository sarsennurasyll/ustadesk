# UstaDesk — transaction auth журнала, статусов и назначения

25.10.2026, baseline72155b1. Scope: общий locked helper transition/addWork/assign.
Standalone reads/public projection/OWNER audit policy и остальные module helpers
не переписывались. Это self-review с actual regressions, не global race proof.

## Причины и baseline

journalScope, вызванный внутри interactive transaction, аутентифицировал через
root Prisma client. При connection_limit1 root auth ждал занятый transaction
connection; следующий findFirst уже выдавал **P2028/HTTP500**. Корректные операции
и обращения к чужому заказу попадали в этот failure path вместо200/201 или404.

Snapshot connection default тоже имел observable failure: owner assignment/status
HTTP update менял RepairOrder во время lock wait. Последующий FOR UPDATE внутри
RepeatableRead выдавал **P2010/SQL40001/HTTP500**. Частичных effects ожидающего
actor не появлялось: это rollback, не доказанный unauthorized commit. Клиент не
получал актуальный404 после unassignment или409/STATUS_CONFLICT после смены статуса.

Полный initial baseline22 cases:9 failed,13 passed. Query recorder сохраняет только
operation/Prisma code/SQL code и rethrows actual error. Два отдельно выбранных
verbose diagnostic cases подтвердили коды выше;20 других в том диагностическом
запуске не выполнялись. Он не считается обязательным full suite. Auth/SQL/error
responses не мокируются и не подменяются успешными значениями.

## Исправление

- journalScope использует createAuthService, связанный с переданным transaction
  client; root authenticator остаётся для обычных standalone reads.
- После Repair lock wait tenant/actor сверяются с первоначальным scoped access,
  но role/assignment/status читаются заново. Старый role не pin/cache: разрешённые
  assigned-technician действия должны переживать administrator downgrade.
- Root locked mutation transaction явно ReadCommitted, даже если connection
  default задаёт snapshot isolation. Callback получает текущий order/role.

Нет новых pool settings, timeout changes, schema/migration или wire fields.
Существующие callbacks/workflow сохраняют expectedStatus, edges, reasoned returns,
active-reservation close guard, assignment target policy, history/work/audit
atomicity и outbox. Late session revoke после final admission не отменяет уже
разрешённую короткую транзакцию. Решение: ADR-055; три OpenAPI descriptions уточнены.

## Regression scope

tests/integration/repair-journal-access-race.test.js —22 actual HTTP/DB cases:

- Три разрешённые и три foreign операции с одним physical connection.
- Два snapshot unassignment wait и один snapshot status conflict.
- Logout и deactivation во время Repair wait для всех трёх операций (6).
- После administrator downgrade: два разрешённых assigned-technician действия,
  два запрещённых admin-only действия, три отказа unassigned technician.

Suite имеет отдельную additive schema; каждый case — синтетического actor с
реальным login и test-only Argon2 hash. Login quota не меняется. Pool connections
получают собственные labels/defaults; distinct pg_backend_pid подтверждает
инициализацию каждого connection. pg_stat_activity/pg_blocking_pids подтверждают
actual wait на нужном writer, а не задержку по таймеру. Holder — настоящая owner
HTTP assignment/transition/work transaction с query barrier после реального write.

Сравниваются persisted order status/assignment и history/work/audit ожидающего
actor. Разрешённые holder effects учтены отдельно. Для rejected action эти effects
остаются прежними; allowed actions имеют ровно одну соответствующую history/work
и audit запись. Database-error list после fix обязана быть пустой: сокрытие SQL
40001 под domain status не прошло бы regression. Старые stage/task assertions
по tenant/RBAC/workflow/assignment/reservation concurrency сохранены.

Raw evidence: `.codex-progress/tmp/repair-journal-access-20261025-akmmh0z_/`.
Public summary: evidence/repair-journal-access-race.json. Secrets/synthetic data/
raw logs остаются ignored; schemas/data не очищаются. Owned connections/Mailpit
закрываются после gates, оригинальные Compose services и volumes сохраняются.
Runner journals и pre-existing PROGRESS diff не редактируются.

## Отдельная незакрытая supervisor observation

Первый full automation run выполнил208 tests и завершился с одним ERROR:
test_actual_supervisor_timeout_kills_child_group получил PermissionError/EPERM в
неизменённом runner.terminate_group при os.killpg(pid,0) после poll. Это не ошибка
JavaScript/auth fix. Изолированный повтор прошёл; дополнительно выполняются bounded
наблюдения того же реального supervisor и полный unmodified recheck. Первоначальный
failed log сохраняется, тесты/exit codes не ослабляются и runner не патчится.
Точная причина единичного EPERM пока не установлена; наблюдение не объявляется
исправленным. Publication требует успешного full recheck, не только isolated test.


## Итоговые gates

- **546/546 Vitest pass**,0 failed/pending, exit0; все22 новых cases pass.
- Focused journal/workplace/reservation suites **35/35 pass**, прежние assertions сохранены.
- Полный automation recheck **208/208 pass**, exit0; original run208 с одним EPERM
  ERROR сохранён отдельно. Isolated supervisor1 и observed supervisor3 runs pass;
  это не доказательство устранения нерепродуцированного EPERM. Protected runner,
  tests и settings не менялись; unmodified full recheck выполнен без observer.
- ESLint, Prisma validate/generate, npm ls --all, critical audit gate, Android
  export и portal build: exit0. bash -n/git diff --check выполняются перед publication.
- Dependency inventory5 High/0 Critical, vendor findings и PostgreSQL SIGSEGV
  остаются открытыми. Native/device/external/production не проверялись заново.
- Исходные2034 runner records и pre-existing PROGRESS diff побайтно сохранены.
  Trusted publisher выполняет Gitleaks/content/history gates и подтверждает SHA
  remote; реальные GitHub push не используются в regression tests.
