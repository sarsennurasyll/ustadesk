# UstaDesk — план автоматической разработки

Дата подготовки: 2026-10-22 (Asia/Almaty). Сейчас подготовлена только автоматизация.
Запуск `./auto-codex.sh run` явно разрешает реализацию 36 подзадач внутри девяти этапов
и публикацию проверенных результатов в разрешённую development ветку.
Полное ТЗ: [PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md). Название JÖNDE заменено на UstaDesk.

## Архитектура и общие решения

```text
apps/mobile/          React Native + Expo Router, JavaScript/JSX
apps/customer-web/    React Web + Vite, клиентский портал
services/api/         Express, модульные routes/controllers/services/policies/schemas
services/api/prisma/  PostgreSQL schema + additive migrations + explicit dev seed
packages/shared/      Zod contracts, enums, ru/kk/en dictionaries
infrastructure/       local development configuration, no production deployment
docs/                 architecture, ERD, OpenAPI, decisions, stage evidence
```

Node.js LTS, npm workspaces, Prisma, Argon2id, JWT, Pino, Socket.IO; тесты Vitest
и Supertest. Источник истины — PostgreSQL. Фото/документы — локальный S3.
Никаких BaaS, TypeScript, фиктивных API или хранений бизнес-данных только в UI.
Деньги KZT в целых минимальных единицах; `10000` означает 100.00 ₸.

Основные сущности из ТЗ вводятся по этапам, все tenant-owned строки имеют
organizationId и безопасные составные связи/индексы. История платежей, склада,
статусов и аудита сохраняется. Архивирование вместо опасных каскадных удалений.

## Исходные полные проверки на границе каждого этапа (NN-04)

1. Прочитать ТЗ, текущий код, PROGRESS.md и предыдущие отчёты; доработать существующее.
2. Реализовать только текущий этап, обновить OpenAPI (`docs/openapi.json`) и docs/stages/NN.md.
3. Написать настоящие unit/integration и `tests/acceptance/stage-NN.test.js`.
4. Выполнить проверки; при проблеме сохранить изменения, вернуть incomplete/blocked.
5. Runner проверяет JSON-отчёт, hash защищённых файлов, артефакты, Prisma validate,
   применяет только additive migrations на выделенную test DB, запускает ESLint,
   unit/integration и все acceptance suites до текущего этапа. Все JSON результаты
   Vitest должны содержать passed assertions без skipped/todo/pending.
6. Runner экспортирует настоящий Expo Android bundle; с этапа 07 собирает Vite web.
   Затем отдельный black-box probe поднимает API и проверяет HTTP, persistence,
   tenant denial, а с этапа 06 — idempotency и concurrent reservation.
7. После всех локальных проверок — verified state и runner-owned GitHub transaction:
   review/secret scan -> commit -> push в codex/ustadesk-development -> подтверждение
   точного SHA на remote. Только затем completed и следующий вызов Codex.
   sync_pending восстанавливается до любой новой разработки, без повторного commit.

Сгенерированные тесты необходимы, но сами по себе не доказывают полноту продукта.
Независимые probes и неизменяемые verifiers дополняют их. Проверка bundle не является
проверкой native build/реального телефона. Непроверенные пункты фиксировать явно.

## Обязательные инженерные контракты

- `services/api/src/server.js` запускается `node ...`, принимает PORT/HOST,
  DATABASE_URL, TEST_DATABASE_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET,
  S3_ENDPOINT/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY/S3_BUCKET/S3_REGION,
  SMTP_HOST/SMTP_PORT, CUSTOMER_WEB_URL, NOTIFICATIONS_EXTERNAL_ENABLED=false.
  CORS разрешает локальный портал, secrets валидируются, NODE_ENV=test допустим.
- `DATABASE_URL` — dev; `TEST_DATABASE_URL` — выделенная test DB. Тесты используют
  test DB и уникальные записи; не очищают/сбрасывают существующие данные.
- Корневые зависимости для прямых проверок: eslint, vitest, prisma, expo, vite
  доступны через npm workspace resolution. Verifier не скачивает отсутствующие CLI.
- Tests: `tests/unit/**/*.test.js`, `tests/integration/**/*.test.js`,
  `tests/tasks/task-NN-MM.test.js`,
  `tests/acceptance/stage-NN.test.js`; Vitest config учитывает эти пути и JSX.
- `docs/openapi.json` содержит OpenAPI 3.x с реальными paths и schemas.
- `docs/stages/NN.md` содержит Implemented / Validation / Limitations / Next steps.
- Root scripts: lint, test:unit, test:integration, test:acceptance; без watch.
- Каждый JSON ответ имеет `{data: ...}` или `{error:{code,message}}`.
  Списки: `{data:{items:[],...}}`. Публичный device содержит только type/manufacturer/model, workshop — name/phone/address. Секретные поля не возвращать, кроме собственных
  токенов авторизации и явно создаваемого public tracking token.
- Enum роли OWNER/ADMINISTRATOR/TECHNICIAN; роли Customer аккаунт не требуют.
- Минимальные acceptance counts и артефакты фиксированы в `.codex-progress/stages.json`.

## Контракты независимого HTTP probe

Формат тел/ответов ниже фиксирован для совместимости с автоматизацией. Дополнительные
поля допускаются. Нельзя менять probe под реализацию; реализация следует контракту.

| Этап | HTTP контракт |
|---|---|
| 01 | GET /health -> 200 `{status:"ok",database:"ok"}` после реального DB ping |
| 02 | POST /api/v1/auth/register `{name,email,password,organizationName}` -> 201 data `{accessToken,refreshToken,user,organization:{id}}`; GET /auth/me -> 200 с Bearer / 401 без; GET /organizations/:id -> 403/404 для чужой |
| 03 | POST /customers `{name,phone}` -> 201 data `{id}`; POST /devices `{customerId,type:"SMARTPHONE",manufacturer,model,serialNumber}` -> 201 data `{id}`; чужой GET /customers/:id -> 403/404 |
| 04 | POST /repairs `{customerId,deviceId,reportedIssue,priority:"NORMAL"}` -> 201 data `{id,status:"ACCEPTED"}`; GET /repairs/:id сохраняется после рестарта; POST /repairs/:id/transitions `{status:"DIAGNOSIS",comment}` -> 200; чужой GET -> 403/404 |
| 05 | POST /diagnostics `{repairOrderId,findings,outcome:"REPAIRABLE"}` -> 201; POST /estimates `{repairOrderId,items:[{type:"LABOR",description,quantity:1,unitPriceMinor:10000}],expiresAt}` -> 201 data `{id,totalMinor:10000}` |
| 06 | POST /inventory `{name,sku,quantity:0,purchasePriceMinor:1000,salePriceMinor:2000,minimumQuantity:1}` -> 201 data `{id}`; POST /stock-movements `{inventoryItemId,type:"RECEIPT",quantity:1,reason}` с Idempotency-Key -> 200/201, повтор с тем же body возвращает тот же id; POST /inventory/:id/reservations `{repairOrderId,quantity:1}`: две одновременные заявки разных активных заказов (ACCEPTED также допустим) -> одна 201 и одна 409; GET /inventory/:id -> data `{quantity:1,reservedQuantity:1,availableQuantity:0}`; POST /payments `{repairOrderId,amountMinor:1000,method:"CASH"}` с Idempotency-Key: повтор возвращает тот же id; GET /payments?repairOrderId=... -> data.items ровно одна эта оплата |
| 07 | POST /repairs/:id/tracking-links -> 201 data `{token,url}`; GET /public/tracking/:token -> 200 data `{orderNumber,device,status,...}`; DELETE /repairs/:id/tracking-links/:token -> 204; после отзыва 404/410. POST /documents `{repairOrderId,type:"INTAKE"}` -> 201 data `{id}`; GET /documents/:id/download -> 200 application/pdf с `%PDF-`; чужой download -> 403/404 |
| 08–09 | GET /notifications -> 200 data `{items:[]}`; все предыдущие probes + обязательные Socket.IO/outbox/security acceptance tests |

В таблице /auth/me и прочие сокращённые пути имеют префикс /api/v1.
Перед диагностикой probe явно переводит заказ в DIAGNOSIS. Создание сметы допускается
в DIAGNOSIS и может перевести заказ в AWAITING_APPROVAL. Резервы разрешены для
активных нетерминальных заказов; разные заказы конкурируют за общий остаток.
Независимый probe создаёт уникальные синтетические записи в test DB; не отправляет
реальные уведомления и не читает production. Записи не удаляются автоматически.

## Этап 01 — Архитектура и настройка проекта

- Согласовать архитектуру monorepo, сущности/связи, RBAC, карту навигации, экраны MVP, API-контракты и инварианты. Сохранить решения в docs; название везде UstaDesk.
- Создать npm workspaces apps/mobile, apps/customer-web, services/api, packages/shared; JavaScript/JSX. Выбрать совместимые актуальные Expo/React Native/Prisma под Node LTS; зафиксировать lockfile и engines.
- Express /health проверяет реальный PostgreSQL и возвращает {status:"ok",database:"ok"}; валидировать ENV, структурированные Pino логи с redaction, единый формат ошибок, graceful shutdown.
- Prisma provider postgresql; начальная Organization и миграция. Локальный compose в infrastructure должен подключаться к тем же DEV/TEST окружениям без удаления runner volumes; не создавать параллельную базу с тем же именем.
- Expo Router: вкладки Главная, Заказы, Клиенты, Склад, Ещё; общий UI Kit, темы, ru/kk/en словари (ru default), loading/empty/error states, конфигурация API URL для симулятора и физического телефона.
- Настроить ESLint, Vitest, Supertest; root scripts lint/test:unit/test:integration/test:acceptance. Тесты в tests/unit, tests/integration, tests/acceptance. Export Android bundle должен реально выполняться; тесты проверяют API->DB, валидацию ENV, ошибки и локализацию.

Критерий завершения: всё перечисленное, минимум **4 passed acceptance tests** текущего этапа, все предыдущие suites и независимые проверки проходят.

Проверяемые модули: общая архитектура/качество. Документация: `docs/stages/01.md`.

## Этап 02 — Авторизация, организации и роли

- Модели User, Organization, OrganizationMember, Invitation, Session, PasswordResetToken, OrganizationSettings; уникальности membership/email, безопасные связи и индексы.
- Регистрация owner+organization атомарно, login/logout/me, access/refresh с rotation/reuse detection и отзывом, активные сессии, Argon2id, восстановление пароля. SMTP только local Mailpit.
- Owner/Administrator/Technician на сервере; Customer без обязательного аккаунта. Tenant берётся из подтверждённого membership, включая смену активной организации; не доверять body/query organizationId.
- Приглашения сотрудников с ограниченным сроком и одноразовым токеном, подтверждение через local email; защищённые экраны Expo и SecureStore без логирования секретов.
- Проверить минимум: register rollback, login success/failure, password hash, refresh rotation, replay/revoke, session logout, invitation expiry/reuse, role denial, IDOR/tenant spoofing, rate-limit, recovery token. Две независимые организации обязательны.

Критерий завершения: всё перечисленное, минимум **12 passed acceptance tests** текущего этапа, все предыдущие suites и независимые проверки проходят.

Проверяемые модули: auth, organizations, members. Документация: `docs/stages/02.md`.

## Этап 03 — Клиенты и устройства

- Модели Customer и Device с organizationId, архивированием, ограничениями на связь устройства с клиентом из другой организации. Телефоны нормализуются в пределах tenant.
- CRUD/архивирование, поиск, pagination, sorting, validation; duplicate warning по телефону, без автоматического объединения.
- Мобильные списки/формы/карточки клиентов и устройств с RHF+Zod, Query cache, debounce, сетевыми ошибками и историей обращений.
- Тесты: доступ owner/admin, ограничения technician, чужие read/update/archive, cross-tenant customer-device association, duplicate normalization, invalid input, пагинация, сохранение после рестарта API.

Критерий завершения: всё перечисленное, минимум **10 passed acceptance tests** текущего этапа, все предыдущие suites и независимые проверки проходят.

Проверяемые модули: customers, devices. Документация: `docs/stages/03.md`.

## Этап 04 — Заказы и история ремонта

- RepairOrder, RepairStatusHistory, RepairWork, Attachment, AuditLog. Номер UST-YYYY-NNNNNN уникален внутри tenant и безопасен при конкурентном создании.
- Полный приём устройства: клиент/устройство/комплектация/состояние/фото/срок/приоритет/цена/мастер. Ввод аванса проводит финансовую операцию только после этапа 06; до него поле явно недоступно.
- Workflow ACCEPTED -> DIAGNOSIS -> AWAITING_APPROVAL -> AWAITING_PARTS/IN_REPAIR -> QUALITY_CHECK -> READY -> DELIVERED; CANCELLED/DECLINED, явная таблица переходов. Возвраты только с правом и причиной.
- Назначение мастера того же tenant, таймлайн, внутренние/публичные заметки, immutable аудит. Фото через локальное S3, лимиты, MIME/content checks, случайные object keys, presigned access; не base64 в БД.
- Dashboard из реальных запросов: counts, overdue, urgent, latest actions, 7/30 day charts; финансовые показатели подключаются на 06. Мобильные создание/список/карточка/фильтры.
- Тесты: недопустимые переходы, technician assignment policy, история/actor/reason, concurrent numbering, tenant IDOR, attachment ownership/type/size, приватность заметок, реальные dashboard counts, сохранность после рестарта.

Критерий завершения: всё перечисленное, минимум **14 passed acceptance tests** текущего этапа, все предыдущие suites и независимые проверки проходят.

Проверяемые модули: repairs, attachments. Документация: `docs/stages/04.md`.

## Этап 05 — Диагностика и согласование стоимости

- Diagnostic, Estimate, EstimateItem, CustomerApproval: версии смет, результаты диагностики, риски, работы/детали/срок действия, история.
- Переход к согласованию и контроль неизменности уже принятой версии; отказ/уточнение/согласие фиксируют отдельное явное действие и время. Просмотр ссылки не означает согласие.
- Подготовить безопасный одноразовый approval challenge; public UI появится на 07. Для существенных согласований отдельная проверка личности, без заявления о юридически подтверждённой подписи.
- Мобильные формы диагностики/сметы/история; суммы в минимальных единицах KZT, серверный расчёт totals и валидация.
- Тесты: неверная цена/количество, total calculation, tenant/role denial, version mismatch, expiry, repeated decision/idempotency, отказ, запрос уточнения, аудит подтверждающего действия.

Критерий завершения: всё перечисленное, минимум **10 passed acceptance tests** текущего этапа, все предыдущие suites и независимые проверки проходят.

Проверяемые модули: diagnostics, estimates. Документация: `docs/stages/05.md`.

## Этап 06 — Склад и финансовый учёт

- InventoryItem, Supplier, StockMovement, StockReservation, Payment, Refund; резерв/списание/освобождение/возврат/корректировка только транзакционно и с причиной.
- Защита от отрицательного остатка и гонок (locking/atomic conditional writes), idempotency keys scoped tenant+operation с fingerprint payload и повторным результатом.
- Работы/детали/скидки/аванс/частичная оплата/возвраты/долг, сохранённая себестоимость, выручка отдельно от поступлений и валовой прибыли. Decimal/integer, стабильная сериализация без float.
- CASH/BANK_TRANSFER/KASPI_MANUAL/OTHER; никаких настоящих платежей или фиктивной Kaspi интеграции. UI склада/поставщиков/финансов, права, min stock alerts, реальный dashboard.
- Тесты: две конкурентные резервации последней детали -> ровно один успех; повторное списание/оплата -> одна запись; idempotency payload conflict; rollback, отмена резерва, возврат, rounding, balance/debt/profit, права и tenant, неизменность истории.

Критерий завершения: всё перечисленное, минимум **16 passed acceptance tests** текущего этапа, все предыдущие suites и независимые проверки проходят.

Проверяемые модули: inventory, stock-movements, payments, reports. Документация: `docs/stages/06.md`.

## Этап 07 — PDF, QR и клиентский веб-портал

- Document, PublicTrackingToken: случайные криптографические токены с hash-at-rest, scope/expiry/revoke; публичная страница React Web подключена к Express.
- Портал показывает только модель/номер/публичный статус/историю/согласованную стоимость/срок/контакты мастерской; не внутренние заметки, полный телефон, email, токены сессий или приватные файлы.
- Шесть PDF на сервере: приём, диагностика, смета, выполненные работы, выдача, гарантия. Встроенный лицензированный шрифт с ru/kk glyphs; цена/реквизиты/QR/места подтверждения.
- Сотрудник сканирует QR в Expo Camera с обязательной авторизацией и tenant check. Customer QR использует отдельный scope. Не кодировать PII.
- Подключить explicit approval action/challenge UI. Добавить rate limits, revoke ссылок, download ACL, Referrer-Policy/no-store для токенизированных страниц.
- Тесты: %PDF и число страниц/извлечённый текст ru/kk, QR decode, чужой download, public allowlist, guessing/revocation/expiry/rate limit, approval challenge/replay, frontend build. Визуальный PDF review документировать отдельно, не подменять байтовой проверкой.

Критерий завершения: всё перечисленное, минимум **10 passed acceptance tests** текущего этапа, все предыдущие suites и независимые проверки проходят.

Проверяемые модули: documents, public. Документация: `docs/stages/07.md`.

## Этап 08 — Уведомления и синхронизация

- Notification и transactional outbox/delivery records: assignment/status/approval/deadline/low-stock, bounded retries/backoff и идемпотентный consumer.
- Email только в локальный Mailpit; Expo Notifications adapter без настоящей отправки в этой автоматизации. Нет ключей -> явный unconfigured. WhatsApp только сформированная deep link, не отправка.
- Socket.IO auth, room по подтверждённому tenant, запрет произвольной подписки/чужого room, проверка отзыва/истечения токена.
- Reconnect -> REST resync + Query invalidation, дедупликация событий, сохранение состояния формы при ошибках/потере связи. Критические офлайн-записи не считать сохранёнными без ответа backend.
- Тесты: чужая socket room, auth expiry/revoke, outbox rollback, retry ceiling, duplicate deliveries, email Mailpit receipt, no configured external push -> no false success, reconnect REST resync, stale cache и network failures.

Критерий завершения: всё перечисленное, минимум **12 passed acceptance tests** текущего этапа, все предыдущие suites и независимые проверки проходят.

Проверяемые модули: notifications. Документация: `docs/stages/08.md`.

## Этап 09 — Тестирование, оптимизация и безопасность

- Весь регрессионный сценарий: owner+organization -> employee -> customer+device -> repair -> assignment -> diagnosis -> estimate+approval -> reserve+consume -> payment -> PDF -> tracking -> delivery; tenant isolation на всех ресурсах.
- Security review: IDOR/RBAC, JWT refresh, abuse/rate-limit, input/file validation, logs/PII/secrets, CORS, headers, socket isolation, backup/recovery, public token safety.
- Профилировать списки/поиск/SQL pagination и индексы, Query cache, image compression, render frequency, budget Android limitations. Все исправления подтверждать regression tests.
- Проверить backup/restore только на отдельной одноразовой local database, без уничтожения dev/test данных. Проверка восстановления с реальными записями, schema constraints и документированным результатом.
- CI GitHub Actions для проверок (может автоматически выполняться после разрешённого push, без deploy/publish): lint/unit/integration/acceptance/build. Аудит зависимостей с отчётом и обработкой недоступного registry без ложного success.
- OPERATIONS: локальный старт, миграции, ENV и будущая VPS схема/backup/restore. PILOT_CHECKLIST: честно отделить выполненные automation checks от device/emulator/PDF visual/store/external delivery/production проверок. Android local preview только если инструменты доступны; никакого EAS upload, store submission или deployment.

Критерий завершения: всё перечисленное, минимум **12 passed acceptance tests** текущего этапа, все предыдущие suites и независимые проверки проходят.

Проверяемые модули: общая архитектура/качество. Документация: `docs/stages/09.md`.

## Остановка и продолжение

Temporary transport/429/5xx/timeout: максимум две повторные попытки (три вызова).
Неисправленные lint/test/probe или incomplete: одна попытка исправления текущего
подзадачи с предыдущим verification.log; при повторной ошибке остановиться. Auth,
quota, permission, повреждённый state, отсутствие обязательных инструментов,
изменение verifiers: остановиться без бесконечного повторения. Следующий запуск
продолжает сохранённые файлы. У completed подзадач перед пропуском проверяются exit codes,
реальные тестовые отчёты, артефакты и remote receipts. Gates учитывают уже реализованные
модули, не требуют будущих функций; весь исходный набор этапа обязателен на NN-04.
Если все 36 completed, выполняется одна полная регрессия этапа 09 и task suites. Ошибка
доказательств/проверки останавливает pipeline, не обнуляя историю.

Внешний сервис без ключа считается unconfigured с локально проверенным адаптером.
Обязательные локальные проверки пропускать нельзя. Невозможность выполнить их
означает blocked, а не completed. Git commit/push разрешены только доверенному
runner после gates и только в codex/ustadesk-development указанного репозитория.
Не выполнять production deployment, другие публикации, отправку сообщений
или удаление пользовательских данных.

## Подзадачи версии 2 — 9 этапов, 36 функциональных результатов

Источник машинных критериев: `.codex-progress/tasks.json`. Каждый вызов Codex выполняет одну подзадачу. Зависимости последовательны; предыдущие подтверждённые результаты используются повторно. У каждой подзадачи отдельные state, JSON report, tests/tasks/task-NN-MM.test.js (минимум 4 настоящих assertions), лог проверок и Git-транзакция. Полные исходные gates этапа обязательны на NN-04; ранние подзадачи проверяют уже доступные модули, прошлые этапы и все предыдущие task suites.

### 01-01 — Monorepo, архитектура и инструменты

Результат / готовность: npm workspaces и lockfile, Node LTS, lint/test scripts; JavaScript/JSX. Зафиксированы границы модулей, ERD, tenant/RBAC и денежные инварианты; unit tests проверяют shared validation.

Зависимости: нет. Артефакты: `package.json`, `package-lock.json`, `eslint.config.js`, `vitest.config.js`, `docs/architecture.md`, `docs/erd.md`, `docs/invariants.md`, `docs/stages/01.md`, `tests/tasks/task-01-01.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `chore(workspace): настроены структура проекта и инструменты качества`. State: `.codex-progress/tasks/01-01.json`.

### 01-02 — Express, PostgreSQL и локальная инфраструктура

Результат / готовность: Реальный /health и Organization migration; Zod ENV, Pino redaction, единые ошибки, graceful shutdown. Интеграционные тесты используют только выделенную test DB; compose совместим с runner volumes.

Зависимости: 01-01. Артефакты: `services/api/package.json`, `services/api/src/server.js`, `services/api/prisma/schema.prisma`, `infrastructure/compose.yaml`, `.env.example`, `docs/openapi.json`, `docs/stages/01.md`, `tests/tasks/task-01-02.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(api): добавлен сервер с проверкой PostgreSQL и обработкой ошибок`. State: `.codex-progress/tasks/01-02.json`.

### 01-03 — Мобильный каркас, темы и локализация

Результат / готовность: Expo Router: Главная, Заказы, Клиенты, Склад, Ещё; API configuration, UI kit и light/dark. ru/kk/en с ru default; loading/empty/error; настоящий Android export.

Зависимости: 01-02. Артефакты: `apps/mobile/package.json`, `apps/mobile/app/_layout.jsx`, `docs/navigation.md`, `docs/stages/01.md`, `tests/tasks/task-01-03.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(mobile): добавлены навигация приложения и три языка интерфейса`. State: `.codex-progress/tasks/01-03.json`.

### 01-04 — Общие API-контракты и проверка каркаса

Результат / готовность: Общие Zod contracts/enums и API client; полное выполнение неизменённых критериев этапа 01. Содержательные stage-01 acceptance, работающий API/DB и документированные ограничения native проверки.

Зависимости: 01-03. Артефакты: `apps/customer-web/package.json`, `docs/api-contract.md`, `docs/stages/01.md`, `tests/tasks/task-01-04.test.js`, `tests/acceptance/stage-01.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, unchanged-full-stage-gates; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `test(foundation): проверена интеграция мобильного каркаса и API`. State: `.codex-progress/tasks/01-04.json`.

### 02-01 — Регистрация и вход владельца

Результат / готовность: User/membership/session models; атомарная регистрация owner+organization, login/me; Argon2id и JWT. Rollback регистрации, неверный пароль, отсутствие plaintext password и tenant spoofing проверены.

Зависимости: 01-04. Артефакты: `docs/stages/02.md`, `tests/tasks/task-02-01.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(auth): добавлена регистрация владельца мастерской и вход`. State: `.codex-progress/tasks/02-01.json`.

### 02-02 — Сессии и восстановление доступа

Результат / готовность: Refresh rotation/reuse detection, logout/revoke и список сессий; password recovery через Mailpit. Одноразовые expiring reset tokens, replay/revoke и rate limits проверены без реальной отправки.

Зависимости: 02-01. Артефакты: `docs/auth.md`, `docs/stages/02.md`, `tests/tasks/task-02-02.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(sessions): добавлены отзыв сессий и восстановление доступа`. State: `.codex-progress/tasks/02-02.json`.

### 02-03 — Организации, сотрудники и роли

Результат / готовность: OWNER/ADMINISTRATOR/TECHNICIAN server policies; активная организация только из membership. OrganizationSettings, expiring one-use invitations; матрица RBAC/IDOR на двух организациях.

Зависимости: 02-02. Артефакты: `docs/stages/02.md`, `tests/tasks/task-02-03.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(roles): реализованы приглашения сотрудников и права организаций`. State: `.codex-progress/tasks/02-03.json`.

### 02-04 — Мобильная авторизация и управление доступом

Результат / готовность: SecureStore, auth boot/loading, refresh/logout, защищённые маршруты; управление сотрудниками по роли. Полные критерии этапа 02, session expiry и отсутствие утечек секретов в UI/logs.

Зависимости: 02-03. Артефакты: `docs/stages/02.md`, `tests/tasks/task-02-04.test.js`, `tests/acceptance/stage-02.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, unchanged-full-stage-gates; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(auth-ui): добавлены защищённые экраны входа и управления сотрудниками`. State: `.codex-progress/tasks/02-04.json`.

### 03-01 — API клиентов и поиск

Результат / готовность: Customer CRUD/archive, tenant scoping, нормализация телефона, duplicate warning без auto merge. Поиск/pagination/sort/валидация; запрет чужого read/update/archive, безопасные ответы.

Зависимости: 02-04. Артефакты: `docs/stages/03.md`, `tests/tasks/task-03-01.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(customers): добавлено управление клиентами мастерской`. State: `.codex-progress/tasks/03-01.json`.

### 03-02 — API устройств и связь с клиентом

Результат / готовность: Device CRUD/archive, manufacturer/model/type/serialNumber, безопасная связь customer-device. Cross-tenant association запрещена, архив и история сохраняются после API restart.

Зависимости: 03-01. Артефакты: `docs/stages/03.md`, `tests/tasks/task-03-02.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(devices): добавлен учёт устройств клиентов`. State: `.codex-progress/tasks/03-02.json`.

### 03-03 — Мобильные списки и формы CRM

Результат / готовность: RHF+Zod формы, Query cache, debounce, empty/error/loading, поиск и пагинация. Карточки клиентов/устройств, предупреждение дублей и ограничения ролей отражают реальный API.

Зависимости: 03-02. Артефакты: `docs/stages/03.md`, `tests/tasks/task-03-03.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(crm-ui): добавлены списки и формы клиентов и устройств`. State: `.codex-progress/tasks/03-03.json`.

### 03-04 — История обращений и надёжность CRM

Результат / готовность: API и мобильные карточки показывают настоящую историю обращений (пустую до появления заказов). Полные критерии этапа 03; persistence, tenant denial, нормализация и навигационные связи проверены.

Зависимости: 03-03. Артефакты: `docs/stages/03.md`, `tests/tasks/task-03-04.test.js`, `tests/acceptance/stage-03.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, unchanged-full-stage-gates; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(crm): добавлена история обращений клиентов и устройств`. State: `.codex-progress/tasks/03-04.json`.

### 04-01 — Приём заказов и нумерация

Результат / готовность: RepairOrder, intake, reportedIssue/priority/assignment; tenant UST-YYYY-NNNNNN устойчив к конкуренции. Связи customer/device tenant-safe; мобильная форма и список заказов; никаких авансов до этапа 06.

Зависимости: 03-04. Артефакты: `docs/stages/04.md`, `tests/tasks/task-04-01.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(repairs): добавлены приём ремонта и нумерация заказов`. State: `.codex-progress/tasks/04-01.json`.

### 04-02 — Статусы и журнал ремонта

Результат / готовность: Все статусы из основного этапа, контролируемые переходы и обязательная причина отката. StatusHistory/RepairWork/AuditLog, private/public notes; гонки и запрещённые переходы проверены.

Зависимости: 04-01. Артефакты: `docs/stages/04.md`, `tests/tasks/task-04-02.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(repairs): добавлены переходы статусов и журнал ремонта`. State: `.codex-progress/tasks/04-02.json`.

### 04-03 — Фото и приватные вложения

Результат / готовность: Attachment и локальный S3; MIME/size validation, случайные ключи, tenant ACL/presigned URLs. ImagePicker/Camera, ошибки загрузки, запрет чужого доступа; никаких PII fixtures и публичных bucket.

Зависимости: 04-02. Артефакты: `docs/stages/04.md`, `tests/tasks/task-04-03.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(attachments): добавлены защищённые фотографии ремонта`. State: `.codex-progress/tasks/04-03.json`.

### 04-04 — Рабочее место мастера и обзор заказов

Результат / готовность: Карточка заказа с работами/историей/вложениями, назначение мастера, фильтры и настоящая сводка. Полные критерии этапа 04: DB persistence/restart, tenant denial и конкурентная нумерация.

Зависимости: 04-03. Артефакты: `docs/stages/04.md`, `tests/tasks/task-04-04.test.js`, `tests/acceptance/stage-04.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, unchanged-full-stage-gates; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(repair-ui): добавлены рабочее место мастера и сводка заказов`. State: `.codex-progress/tasks/04-04.json`.

### 05-01 — Диагностика устройства

Результат / готовность: Diagnostic с findings/outcome/repairOrderId, роль мастера, история изменений; только допустимый статус. Мобильная диагностика; валидация, чужой заказ и audit history проверены.

Зависимости: 04-04. Артефакты: `docs/stages/05.md`, `tests/tasks/task-05-01.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(diagnostics): добавлены результаты диагностики устройства`. State: `.codex-progress/tasks/05-01.json`.

### 05-02 — Версии сметы и расчёт стоимости

Результат / готовность: Estimate/EstimateItem: работы/запчасти, risk/expiry/version; KZT integer minor units. Мобильный редактор, server totals, invalid quantity/price и сохранение предыдущих версий проверены.

Зависимости: 05-01. Артефакты: `docs/stages/05.md`, `tests/tasks/task-05-02.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(estimates): добавлены версии смет и точный расчёт стоимости`. State: `.codex-progress/tasks/05-02.json`.

### 05-03 — Согласование и решение клиента

Результат / готовность: CustomerApproval: scoped expiring challenge; просмотр ссылки не является согласием. approve/reject/clarification, idempotency/replay/version binding и audit; UI персонала, локальные тесты.

Зависимости: 05-02. Артефакты: `docs/stages/05.md`, `tests/tasks/task-05-03.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(approvals): добавлено явное согласование стоимости ремонта`. State: `.codex-progress/tasks/05-03.json`.

### 05-04 — Мобильный процесс диагностики и смет

Результат / готовность: Связанный сценарий диагностика→смета→решение; история версий, отказ, уточнение и статус ремонта. Полные критерии этапа 05; expired/stale version/чужое согласование и ошибки сети проверены.

Зависимости: 05-03. Артефакты: `docs/stages/05.md`, `tests/tasks/task-05-04.test.js`, `tests/acceptance/stage-05.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, unchanged-full-stage-gates; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(estimate-ui): добавлены история смет и решения по диагностике`. State: `.codex-progress/tasks/05-04.json`.

### 06-01 — Каталог запчастей и приход

Результат / готовность: InventoryItem/Supplier/StockMovement; receipt/adjustment, reason, immutable ledger, tenant-safe API. Идемпотентный приход, мобильный каталог/остатки/минимум, точная себестоимость и запрет отрицательных остатков.

Зависимости: 05-04. Артефакты: `docs/stages/06.md`, `tests/tasks/task-06-01.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(inventory): добавлены каталог запчастей и приход на склад`. State: `.codex-progress/tasks/06-01.json`.

### 06-02 — Резервирование и списание

Результат / готовность: Транзакционные reserve/consume/release, резерв на заказ и безопасная отмена; мобильный выбор запчастей. Два заказа за последнюю деталь: ровно один успех; idempotency/replay и сверка available/reserved.

Зависимости: 06-01. Артефакты: `docs/stages/06.md`, `tests/tasks/task-06-02.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(inventory): добавлены резервирование и списание запчастей`. State: `.codex-progress/tasks/06-02.json`.

### 06-03 — Платежи, возвраты и задолженность

Результат / готовность: Payment/Refund immutable ledger; авансы/частичные оплаты/discount/debt, integer money. CASH/BANK_TRANSFER/KASPI_MANUAL/OTHER только вручную; mobile payments и отсутствие повторного списания.

Зависимости: 06-02. Артефакты: `docs/stages/06.md`, `tests/tasks/task-06-03.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(payments): добавлены платежи возвраты и учёт задолженности`. State: `.codex-progress/tasks/06-03.json`.

### 06-04 — Финансовые отчёты и складская сверка

Результат / готовность: Себестоимость/прибыль/выручка/долг считаются раздельно; реальные API и мобильные отчёты/дашборд. Полные критерии этапа 06: concurrency, idempotency, tenant permissions, refunds и ledger reconciliation.

Зависимости: 06-03. Артефакты: `docs/stages/06.md`, `tests/tasks/task-06-04.test.js`, `tests/acceptance/stage-06.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, unchanged-full-stage-gates; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(reports): добавлены финансовые отчёты и сверка склада`. State: `.codex-progress/tasks/06-04.json`.

### 07-01 — Защищённые ссылки и публичный API

Результат / готовность: Случайные scoped expiring tracking tokens, revoke, allowlist публичного ответа; rate limits. Нет внутренних заметок/телефонов клиента/финансов; expired/revoked/guessing/tenant denial tests.

Зависимости: 06-04. Артефакты: `docs/stages/07.md`, `tests/tasks/task-07-01.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(portal): добавлены отзывные ссылки отслеживания ремонта`. State: `.codex-progress/tasks/07-01.json`.

### 07-02 — Документы PDF и контроль скачивания

Результат / готовность: Все шесть типов PDF по ТЗ; RU/KK шрифты, расчёты, организация, immutable document snapshot. Локальное хранение/ACL, PDF parser/content/font checks, чужое скачивание запрещено; fixtures PDF не публикуются.

Зависимости: 07-01. Артефакты: `docs/documents.md`, `docs/stages/07.md`, `tests/tasks/task-07-02.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(documents): добавлены документы PDF с защищённым скачиванием`. State: `.codex-progress/tasks/07-02.json`.

### 07-03 — Клиентский веб-портал и QR

Результат / готовность: React Web/Vite: статус/смета/разрешённые фото и документы, QR с безопасной ссылкой без PII. QR decode и Vite build; expired/revoked/error/loading и адаптивность; нет закрытых данных в bundle.

Зависимости: 07-02. Артефакты: `apps/customer-web/index.html`, `docs/stages/07.md`, `tests/tasks/task-07-03.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, web-build; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(portal-ui): добавлены клиентский портал и QR отслеживания`. State: `.codex-progress/tasks/07-03.json`.

### 07-04 — Согласование стоимости через портал

Результат / готовность: Портал использует явный challenge текущей версии сметы; approve/reject/clarification с безопасной обратной связью. Полные критерии этапа 07: просмотр не подтверждает смету, replay/stale/expiry, PDF и QR security.

Зависимости: 07-03. Артефакты: `docs/stages/07.md`, `tests/tasks/task-07-04.test.js`, `tests/acceptance/stage-07.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, web-build, unchanged-full-stage-gates; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(portal): добавлено подтверждение сметы через клиентский портал`. State: `.codex-progress/tasks/07-04.json`.

### 08-01 — Очередь событий и история уведомлений

Результат / готовность: Транзакционный outbox, локальный worker, retries/backoff/dedup и delivery history. Crash/retry/idempotency, отделение доменной транзакции от доставки, tenant-filtered notifications API.

Зависимости: 07-04. Артефакты: `docs/notifications.md`, `docs/stages/08.md`, `tests/tasks/task-08-01.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, web-build; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(notifications): добавлены очередь событий и история уведомлений`. State: `.codex-progress/tasks/08-01.json`.

### 08-02 — Локальные адаптеры доставки

Результат / готовность: Email только Mailpit; Expo push честно unconfigured без отправки; WhatsApp только deep link. Шаблоны ru/kk/en, настройки организации и mobile history; тесты адаптеров/ошибок без внешних сообщений.

Зависимости: 08-01. Артефакты: `docs/stages/08.md`, `tests/tasks/task-08-02.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, web-build; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(notifications): добавлены локальная почта и адаптеры уведомлений`. State: `.codex-progress/tasks/08-02.json`.

### 08-03 — Авторизованные события Socket.IO

Результат / готовность: Socket.IO auth, tenant/role rooms, token expiry/revoke; события только после DB commit. Cross-tenant subscribe/emit запрещены; reconnect, dedup/order и отключение просроченной сессии проверены.

Зависимости: 08-02. Артефакты: `docs/synchronization.md`, `docs/stages/08.md`, `tests/tasks/task-08-03.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, web-build; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(sync): добавлены защищённые события обновления данных`. State: `.codex-progress/tasks/08-03.json`.

### 08-04 — Синхронизация мобильного клиента

Результат / готовность: REST resync при reconnect, Query invalidation/dedup, offline/error UI и сохранение пользовательского ввода. Полные критерии этапа 08: сетевые сбои, outbox retry, сокетные комнаты и отсутствие фиктивной offline записи.

Зависимости: 08-03. Артефакты: `docs/stages/08.md`, `tests/tasks/task-08-04.test.js`, `tests/acceptance/stage-08.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, web-build, unchanged-full-stage-gates; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `feat(sync-ui): добавлены восстановление соединения и обновление экранов`. State: `.codex-progress/tasks/08-04.json`.

### 09-01 — Регрессия бизнес-процессов

Результат / готовность: Сквозной сценарий приём→диагностика→согласование→склад→ремонт→оплата→выдача, две организации. Регрессия отмен/возвратов/конкуренции/ссылок/сетевых сбоев; документация найденных исправленных дефектов.

Зависимости: 08-04. Артефакты: `docs/stages/09.md`, `tests/tasks/task-09-01.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, web-build; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `test(workflow): проверен полный цикл ремонта и финансового учёта`. State: `.codex-progress/tasks/09-01.json`.

### 09-02 — Безопасность и изоляция организаций

Результат / готовность: RBAC/IDOR, JWT replay/revoke, SQL injection/XSS, rate limit/CORS, files/public links/socket rooms review. Secrets/log redaction и dependency audit с отчётом; критические риски устранены, нельзя скрывать failures.

Зависимости: 09-01. Артефакты: `docs/SECURITY.md`, `docs/stages/09.md`, `tests/tasks/task-09-02.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, web-build, critical-dependency-audit; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `test(security): проверены доступ и изоляция данных организаций`. State: `.codex-progress/tasks/09-02.json`.

### 09-03 — Производительность PostgreSQL и интерфейса

Результат / готовность: Измеримые baseline/after запросы, индексы EXPLAIN для list/search, pagination и устранение N+1. Query invalidation/cache, mobile UX error/loading; доказательство неизменности финансовых/tenant инвариантов.

Зависимости: 09-02. Артефакты: `docs/stages/09.md`, `tests/tasks/task-09-03.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, web-build, critical-dependency-audit; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `perf(database): оптимизированы запросы и индексы рабочих списков`. State: `.codex-progress/tasks/09-03.json`.

### 09-04 — Локальная эксплуатация и готовность к пилоту

Результат / готовность: CI только lint/tests/build без deploy/publish; backup/restore проверен в отдельной временной базе без удаления текущей. Полные критерии этапа 09, честный список manual/device/native/PDF/external проверок и блокеров пилота.

Зависимости: 09-03. Артефакты: `docs/OPERATIONS.md`, `docs/PILOT_CHECKLIST.md`, `.github/workflows/ci.yml`, `docs/stages/09.md`, `tests/tasks/task-09-04.test.js`, `tests/acceptance/stage-09.test.js`.

Обязательные проверки: safe-artifacts, lint, unit, task-acceptance, prisma-validate, additive-migrations, integration, independent-http, expo-export, web-build, unchanged-full-stage-gates, critical-dependency-audit; Git diff, секреты, commit/push/точный SHA.

Commit после проверок: `ci(quality): добавлены проверки CI и инструкции локальной эксплуатации`. State: `.codex-progress/tasks/09-04.json`.

## Skills и продолжение независимых сессий

Разбиение 9/36 и критерии этапов не меняются. Выбор 2–4 процедур на задачу находится
в `.codex-progress/skills-routing.json`, реестр — `docs/SKILLS_REGISTRY.md`.
Сначала docs/DEVELOPMENT_CONTEXT.md, релевантная строка MODULE_MAP и Git diff;
затем текущая секция плана, нужные contracts/source/dependency reports. Навыки и
references загружаются выборочно, весь план/репозиторий заново читать не требуется.

docs/architecture.md и docs/api-contract.md сохраняют прежние целевые имена.
Принятые решения с причинами/альтернативами — docs/DECISIONS.md. После подзадачи
обновить только изменившиеся технические факты; выполнить все прежние mandatory
checks. Память содержит явное planned/implemented и не заменяет PROGRESS/state.
