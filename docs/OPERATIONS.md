# UstaDesk — локальная эксплуатация

Node 24 LTS, npm lockfile, PostgreSQL 17, PostgreSQL client >= server version,
локальные MinIO и Mailpit. scripts/dev/local.py сохраняет project/volumes и передаёт
private ENV; не запускать второй dev Compose project. См. infrastructure/README.md и .env.example.
Никогда не копировать runtime.env, пароли, токены или дампы в Git/логи/CI artifacts.

## Старт и обновление

1. Проверить Node (`node --version`), `git status`, доступность локальных сервисов.
   На этой машине Node 24: `/opt/homebrew/opt/node@24/bin`; PostgreSQL client 17:
   `/opt/homebrew/opt/libpq/bin` (обычный PATH выбирал pg_dump 14).
2. `npm ci`, затем `npm run prisma:generate -w services/api` и
   `npm run prisma:validate -w services/api`.
3. Проверить назначение DATABASE_URL, сделать защищённый backup перед обновлением.
   Применить только `npm run migrate:deploy -w services/api`.
   Не использовать migrate dev/reset, shadow database, baseline/resolve или db push.
   P3005/утрата истории — остановка и отдельная maintenance-процедура.
4. `npm run start -w services/api`; проверить `/health` (реальный SELECT 1).
   Для UI: `npm run start -w apps/mobile`, `npm run dev -w apps/customer-web`.
   API loopback по умолчанию; device networking требует отдельной ручной настройки.
5. После обновления: `npm run lint`, `npm run test:unit`,
   `npm run test:integration`, `npm run test:acceptance`,
   `npm run export:android -w apps/mobile`, `npm run build -w apps/customer-web`,
   `npm audit --audit-level=critical`. Полный `npm audit` показывает также
   noncritical findings: решение и остатки в docs/SECURITY.md.

TEST_DATABASE_URL — только localhost/ustadesk_test. Vitest создаёт свежую
`test_run_*` schema и применяет миграции; данные прежних запусков не очищаются.
JWT_ACCESS_SECRET/JWT_REFRESH_SECRET задаёт local ENV; не менее 32 символов для access.
Локальная среда использует private loopback S3 и Mailpit. Конфигурация отдельного
public S3 signer, HTTPS/privacy gates и явного authenticated TLS SMTP opt-in —
[в integrations.md](integrations.md). NOTIFICATIONS_EXTERNAL_ENABLED=false сохраняет
remote notification email UNCONFIGURED. Реальные внешние подключения/deployment
в Goal-сессии не выполняются. Expo UNCONFIGURED, WhatsApp link-only, Kaspi — ручная отметка.

## Проверяемый restore drill

`npm test -- tests/tasks/task-09-04.test.js` создаёт синтетические tenant/customer/
device/repair через настоящий API. `scripts/operations/restore-drill.js` разрешает
только isolated test_run schema в localhost/ustadesk_test, делает pg_dump custom
этой schema и pg_restore --exit-on-error в **новую** `ustadesk_restore_<uuid>` DB.
Нужны CREATEDB и право установки pg_trgm; отсутствие прав — ошибка без fallback.
Перед CREATE DATABASE проверяются версии pg_dump и pg_restore относительно сервера.
По умолчанию проверяется PATH, затем установленный Homebrew libpq на macOS.
`PG_BIN_DIR` явно выбирает каталог обоих клиентов; несовместимый или недоступный
клиент останавливает drill до создания БД. Настройки пользователя не изменяются.
Клиентские пароли передаются через окружение дочернего процесса, не argv.
Архив хранится только в `.local/tmp/ustadesk_restore_*/snapshot.dump`
(directory 0700, archive 0600); не загружать его во внешние сервисы.

Проверяются реальные записи и связи, unique/FK (включая cross-tenant rejection),
авторизация через восстановленный API и сохранность исходной записи. Исходная БД
и данные не удаляются, restore не использует --clean. Новая DB/архив остаются для
диагностики; retention и удаление выполняются отдельно уполномоченным оператором.
Это проверка PostgreSQL schema/data, не восстановление S3: PDF/фото bytes требуют
отдельной согласованной копии private object store и сверки SHA-256.

Локальный drill передаёт pg_dump/pg_restore session-only PGOPTIONS
`-c max_parallel_workers_per_gather=0`. Большое число сохранённых test schemas
может заставить catalog query использовать parallel hash и исчерпать Docker
/dev/shm64MiB. Serial planning избегает этого требования для drill connections;
глобальные PostgreSQL/Docker настройки и полнота dump/restore не меняются.
Ошибки по-прежнему останавливают проверку; fallback, clean или удаление schemas
не выполняются. Реальные restore/FK/auth assertions и сохранность исходной
server setting проверяет task-09-04; диагностика: audit/REMEDIATION_11.md.

## Наблюдение, остановка, восстановление

`/health` проверяет DB, но не готовность S3/SMTP. Проверять ошибки API, возраст
outbox/DEAD и UNCONFIGURED delivery в истории; не считать их успешной отправкой.
Состояние миграций: `npm exec -w services/api -- prisma migrate status`.
SIGTERM/SIGINT закрывают API и Prisma; не удалять volumes. После перезапуска workers
восстанавливают lease, REST resync перечитывает источник истины. SMTP at-least-once:
при crash возможен повтор. Повтор финансовой операции — только с прежним ключом.
При инциденте остановить записи, сохранить безопасную диагностику и копию;
не откатывать применённый SQL редактированием. Исправление — additive migration.
Миграция workspace indexes требует pg_trgm privilege и окна блокировки CREATE INDEX;
контролировать GIN pending list/autovacuum, см. docs/stages/09.md.

## Будущая VPS схема (не развёрнута)

TLS reverse proxy → API/portal; PostgreSQL и private S3 вне публичной сети,
минимальные DB roles, secrets вне Git, encrypted off-host backups с retention,
мониторинг и согласованные RPO/RTO. Перед запуском определить владельца backup,
расписание/retention, хранение ключей, копирование объектов и регулярный restore
в отдельную среду с проверкой ledger/tenant/FK/SHA-256 и измерением RTO.
Проверить требования Казахстана к персональным данным. Production restore,
TLS/domain, firewall, capacity и disaster recovery здесь не проверялись.

CI `.github/workflows/ci.yml`: read-only contents, без secrets/publish/deploy;
изолированные PostgreSQL/Mailpit/MinIO, lint/tests/Prisma/audit/Expo/Vite.
CI не загружает дампы, ENV или artifacts. GitHub запуск проверяется после обычного разрешённого push.
Runner закреплён на Ubuntu 24.04. `scripts/ci/postgres-client.sh` устанавливает
client17 через [официальный подписанный PGDG repository](https://www.postgresql.org/download/linux/ubuntu/):
штатный APT runner не предоставил `postgresql-client-17` (Actions40648239161).
Trust key ограничен PGDG через `Signed-By`; network retries ограничены. Helper
отказывается менять macOS/не-CI host. `PG_BIN_DIR=/usr/lib/postgresql/17/bin`
выбирает проверенные pg_dump/pg_restore17; обязательный isolated restore drill
и запрет клиента с major ниже server major по-прежнему действуют.

## Photo deletion and recovery processing (audit remediation)

Apply additive migration 202610240024_attachment_deletions before starting the new
API. Existing migrations/volumes are unchanged. Photo DELETE confirms logical
revocation; the worker removes bytes afterwards. Already issued signed URLs can
remain valid for their original <=60s TTL. Monitor AttachmentDeletion state,
attempts, availableAt/errorCode (technical metadata only). RETRY backs off, DEAD
needs investigation after five attempts. Do not restore revoked access to hide a
physical-delete failure or change the configured bucket with pending jobs. A
reviewed retry can reset a specific DEAD job after fixing the cause; no mass reset
or queue deletion. Historical active metadata with missing bytes is not repaired
by this migration: investigate backups rather than fabricate replacement files.

JWT_ACCESS_SECRET is mandatory at startup (>=32); health remains DB-only. Recovery
202 is acceptance, including on SMTP outage. RECOVERY_MAIL_UNAVAILABLE and
RECOVERY_WORK_FAILED contain no address/token/raw error. Bounded recovery queue is
volatile and drained on graceful shutdown; crash can lose work. Re-request is safe,
but this is not durable email replay. Email transport remains loopback-only.


## CX-02 — отдельная локальная проверка контейнерной схемы

Конфигурация подготовки VPS: infrastructure/production/README.md. API/portal
Dockerfile, one-shot migrate и TLS gateway отделены от dev Compose. Только
изолированный local override использует internal CA и отдельные synthetic volumes;
настоящий public domain/ACME/VPS не запускались. scripts/operations/encrypted-backup.js
добавляет authenticated CMS backup и restore в новую test DB; прежний restore-drill
по умолчанию сохранён. Private recipient key вне Git и отдельно от backup source.
Внешние backup copies, расписание, alerts и deployment требуют согласования.

## CX-04 — origin портала и срок клиентской ссылки

До запуска нового API после защищённого backup применить additive migration
`202610270026_customer_tracking_links` обычным `prisma migrate deploy`.
Она добавляет `OrganizationSettings.trackingExpiresInDays` с default30 и CHECK1..30;
прежние миграции не редактируются. Production требует явный `PORTAL_ORIGIN` —
HTTPS origin портала без path/query/fragment/credentials, доступный клиенту.
Не подставлять API origin или недоверенные Host/X-Forwarded-* запросов.
Compose требует ENV до запуска; ошибка отсутствия/формата останавливает API.
Для локального телефона указать реально доступный ему портал; default loopback
годится только на том же устройстве. Копирование/Share открывает composer и не
доказывает доставку. Детали одноразового ответа и отзыва: customer-links.md.
