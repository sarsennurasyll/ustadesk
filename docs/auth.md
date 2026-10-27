# UstaDesk: сессии и восстановление доступа

Реализованы API подзадач 02-01 и 02-02. Mobile auth/UI, приглашения и изменение
ролей относятся к последующим подзадачам. Wire contracts: docs/openapi.json;
валидация: packages/shared/src/index.js; owner: services/api/src/modules/auth.

Access JWT HS256 живёт 15 минут, содержит subject и sid. Каждый protected запрос
проверяет в PostgreSQL срок/отзыв сессии, active membership и user subject.
Сессия ограничена одним membership и 30 днями с создания, без sliding expiry.
Клиентские organizationId и role не участвуют в авторизации.

- POST /api/v1/auth/refresh `{refreshToken}` → 200 identity/accessToken/refreshToken.
  Opaque token: 48 случайных байт, SHA-256 digest в базе. Rotation заменяет hash,
  сохраняя использованный hash в RefreshUse. Повтор любого старого токена → 401
  и committed revoke всей сессии, включая новый refresh и все её access tokens.
  Два конкурентных refresh дают 200/401 и отзывают сессию победителя: клиент
  обязан сериализовать refresh; после неоднозначного сетевого повтора нужен login.
- GET /api/v1/auth/sessions?page=1&pageSize=20 → data.items/pagination.
  Только активные сессии текущего membership; pageSize ≤100. Allowlist:
  id, createdAt, expiresAt, current. Hashes и чужие user/tenant данные скрыты.
- DELETE /api/v1/auth/sessions/:id → `{data:{revoked:true}}`.
  OWNER/ADMINISTRATOR/TECHNICIAN управляют только собственными сессиями своего
  membership; чужая сессия → 404. Повторный revoke собственной другой сессии
  успешен. POST /auth/logout отзывает текущую; следующий запрос с ней → 401.
- POST /api/v1/auth/forgot-password `{email}` → 202 `{data:{accepted:true}}`
  одинаково для известного/неизвестного email, без ожидания lookup/SMTP. Известному создаётся одноразовый
  token на 15 минут, предыдущие reset tokens отзываются. Token только в письме;
  API, логи и БД не содержат его открытого значения.
- POST /api/v1/auth/reset-password `{token,password}` → 200 `{data:{reset:true}}`.
  Argon2id password, consumption всех reset tokens и revoke всех сессий пользователя
  во всех membership выполняются одной транзакцией. Expired/replay/wrong scope →
  401 без изменения пароля. Параллельные reset дают ровно один успех.

User row lock сериализует login/refresh/recovery/reset. Login после смены hash
не выпускает сессию по прежнему паролю. Refresh повторно читает состояние после
lock; reset/revoke не позволяют оживить отозванную сессию.

Rate limits в AuthRateLimit атомарны и общие для API процессов: 15 минут,
300 запросов на endpoint/IP; login дополнительно 10 на normalized email,
recovery — 5. Malformed запросы тоже расходуют IP limit. X-Forwarded-For не
доверенный: Express trust proxy отключён. 429 RATE_LIMITED не раскрывает аккаунт.
IP/email ключи хранятся только в виде digest. За reverse proxy нужна отдельная
проверенная настройка trusted proxies; текущий лимит использует socket IP.

Почтовый адаптер по умолчанию использует nodemailer с literal loopback SMTP_HOST
(localhost/127.0.0.1/::1) и SMTP_PORT из local ENV. Явный SMTP_ALLOW_REMOTE требует
auth/from и verified TLS без plaintext fallback; см. integrations.md (ADR-063).
Не настроен → 503 MAIL_UNCONFIGURED для любого email. HTTP 202 подтверждает только
приём запроса: lookup/token issuance/SMTP выполняются в bounded volatile queue
(64 pending на auth router). Переполнение → 503 RECOVERY_BUSY независимо от email.
SMTP failure не меняет публичный ответ: недоставленный token инвалидируется,
оператор получает RECOVERY_MAIL_UNAVAILABLE без email/token/raw error. Graceful
shutdown ждёт pending recovery перед отключением Prisma; crash может потерять
очередь, нужно повторить запрос. Raw token не хранится в outbox/БД, только hash.
SMTP после commit; приём Mailpit не означает внешнюю доставку. При crash между
commit/send недоставленный hash истекает за 15 минут. ADR-035.
В конкурентных recovery только последний созданный token остаётся действующим;
порядок получения писем может отличаться от порядка создания.

Локальная проверка: scripts/dev/local.py предоставляет SMTP_HOST/SMTP_PORT, MAILPIT_URL
(loopback HTTP API) и TEST_DATABASE_URL. `npm test` проверяет реальные HTTP/DB,
Mailpit search/message API, expiry, replay, role/tenant scope и concurrency.
Без удаления чужих писем или данных. Тесты используют example.test.
SMTP failure изолирован только на границе адаптера, операции БД настоящие.
Prisma validate/generate и migrate deploy запускаются на выделенной test DB;
независимые gates: verify_tasks.py --task 02-02 (см. docs/stages/02.md).

История RefreshUse сохраняется для обнаружения всех replay до окончания сессии.
Автоматическая очистка истёкших сессий/reset/limiter keys ещё не реализована;
плановый retention должен сохранять replay evidence до expiresAt.
Device/emulator/native, внешний SMTP и production не проверялись.

Тестовые прогоны изолированы схемами test_run_* в dedicated ustadesk_test (ADR-019).
Vitest globalSetup применяет настоящие миграции перед workers; новый прогон
не наследует IP-счётчики предыдущего. Внутри схемы лимиты остаются общими и
сохраняются между подключениями/API restart. Регрессионный тест
tests/integration/auth-rate-isolation.test.js проверяет HTTP 429 после 300
запросов, сохранение блокировки и недоверие X-Forwarded-For.
