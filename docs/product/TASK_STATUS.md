# CX Task Status

Регистрация:25.10.2026. Источник: [Master Report](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), приложение A и таблица A.1. Все39 ID сохранены.

Статусы: PENDING, IN_PROGRESS, VERIFIED, BLOCKED, DEFERRED. Регистрация не подтверждает реализацию; перед началом каждой задачи сверить код и тесты. VERIFIED требует всех acceptance checks и commit SHA. Фазы источника не заменяются организационными фазами [ROADMAP](ROADMAP.md). P2 не задерживают MVP; CX-34 ожидает business decision.

## CX-01. Реальные S3 и SMTP по конфигурации; фото доступны на телефоне

- Приоритет: P0. Фаза источника: 1.
- Зависимости A.1: —.
- Модули: `services/api/src/modules/attachments/storage.js`, `services/api/src/modules/auth/mail.js`, `notifications/adapters.js`, `services/api/src/config.js`, `app.js`, `server.js`, `services/api/src/modules/notifications/adapters.js`, `.env.example`, `docs/DECISIONS.md`, `docs/OPERATIONS.md`.
- Статус: **VERIFIED**.
- Результат проверки: configured private S3/public signer, authenticated TLS SMTP и explicit server adapter wiring прошли focused SDK/transport и real Express/PG/MinIO/Mailpit checks. Cumulative `.local/quality/20261027-145431-ac737f2b/`:764/764 app tests (0 skipped),84 Python, Prisma/lint, critical audit (0 Critical,4 High), Android/portal builds и HTTP/DB probe PASS. Final focused20/20 включает production startup config rejection без значений секретов. Исправлен DB-generated queue default (additive migration025); обычный push и точный SHA на remote подтверждены. Private evidence: `.local/tmp/cx-01-20261026/`. Физический телефон и настоящий cloud S3/SMTP/TLS provider не проверены, реальных внешних отправок/deployment нет.
- Commit SHA после выполнения: `dd9f9bfb979ef98c4587d3365b4f63c541aae612` (код/документация); queue-clock prerequisite: `d524af14331da4e986f3ee015b4b7ac2f3c9acb3`; local QA: `b7043eff876a109b0e664f6a70a6e906f13331e6`.
- Проверки: unit для `createStorage` (выбор endpoint, отказ http в production), unit для mailer (allow-remote, TLS, from); существующие интеграционные — без изменений.

**Критерии приёмки (полностью из источника):**
- [x] В development без новых переменных поведение идентично текущему (существующие тесты зелёные).
  - [x] В production с `S3_ENDPOINT=https://…` и `S3_PUBLIC_ENDPOINT` подписанный URL содержит публичный хост, а не loopback.
  - [x] Production-старт с `http://` удалённым endpoint или без `SMTP_FROM` при `SMTP_ALLOW_REMOTE=true` завершается ошибкой конфигурации без печати значений секретов.
  - [x] Письмо восстановления пароля доставляется через локальный Mailpit (dev) и через TLS-транспорт (unit-тест с моком транспорта).
  - [x] Логи не содержат `S3_SECRET_ACCESS_KEY` и `SMTP_PASSWORD` (redact уже есть в `logger.js`; добавить `SMTP_PASSWORD` в проверку).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-01.

## CX-02. Production-развёртывание в Казахстане

- Приоритет: P0. Фаза источника: 1.
- Зависимости A.1: CX-01.
- Модули: `infrastructure/*`, `.github/workflows/ci.yml`, `infrastructure/production/*`, `docs/OPERATIONS.md`, `docs/DECISIONS.md`.
- Статус: **BLOCKED** (внешние production steps; локальная подготовка проверена).
- Результат проверки: локальная подготовка реализована: API/migrate/portal images, isolated TLS Compose, encrypted CMS backup/restore + daily-entry/scheduler templates. Production/local config PASS; реальные container/TLS/HTTP checks28/28, backup/restore suites10/10. Финальный gate `.local/quality/20261027-193641-fdcc6979/` прошёл769/769 app (0 skipped) +84 Python, Prisma/lint, critical audit, builds/probe; daily-entry regression включён. Loopback backup access и actual container DB dump/decrypt/37 TOC data entries подтверждены, missing-port fail-closed; backup source preserved. Exact staged container/TLS/HTTP recheck28/28 PASS, own project stopped/volumes retained. Ordinary push и повторный index/history/Gitleaks PASS. Initial Caddy file-capability и npm mixed devOptional CLI проблемы исправлены и проверены в реальном image. Private evidence `.local/tmp/cx-02-20261027/`; source policy26 files PASS. Настоящий KZ VPS/domain/ACME, production ENV вне checkout, off-host DB/object copies, включение расписания и реальные alerts не разрешены/не проверены (PD-009); это не production readiness.
- Commit SHA после выполнения: — (полная CX ещё не VERIFIED); локальная подготовка опубликована: `83d35d01c6dd12619782ca7eb604625e3e451725`, exact remote SHA подтверждён.
- Проверки: `docker compose config` в CI (новый шаг); unit-тесты не требуются.

**Критерии приёмки (полностью из источника):**
- [x] `docker compose -f infrastructure/production/compose.yaml config` валиден.
  - [x] Локальный прогон production-compose с самоподписанным сертификатом: `/health` 200, портал открывается, `/api/v1/auth/login` работает.
  - [x] Скрипт бэкапа создаёт зашифрованный дамп; restore-drill восстанавливает его в новую БД и проходит проверки.
  - [ ] Секреты только через env-файл вне репозитория; в репозитории — шаблон.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-02.

## CX-03. Релизная сборка Android

- Приоритет: P0. Фаза источника: 1.
- Зависимости A.1: CX-02.
- Модули: `infrastructure/*`, `.github/workflows/ci.yml`, `apps/mobile/app.json`, `app.config.js`, `apps/mobile/eas.json`, `apps/mobile/assets/*`, `docs/OPERATIONS.md`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] `npx expo export --platform android` проходит (как в CI).
  - [ ] Конфиг production-профиля содержит https API URL; при пустом URL сборка завершается ошибкой.
  - [ ] Иконка и splash отображаются (проверка вручную на устройстве — отметить в отчёте как ручную).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-03.

## CX-04. Ссылка статуса при приёме и отправка в WhatsApp

- Приоритет: P0. Фаза источника: 1.
- Зависимости A.1: CX-01.
- Модули: `services/api/src/modules/repairs/{service,workflow}.js`, `services/api/src/modules/public/service.js`, `public/routes.js`, `repairs/service.js`, `config.js`, `packages/shared/src/index.js`, `apps/mobile/src/ui/ShareLink.jsx`, `apps/mobile/src/repairs/workplace.jsx`, `docs/openapi.json`.
- Статус: **VERIFIED**.
- Результат проверки: backend intake/absolute origin/rotate/TTL migration026 и mobile ShareLink/card memory flow реализованы. backend-isolated18/18, sharing-components9/9, native-config-tests2/2 PASS; реальные PostgreSQL rollback/post-lock RBAC/idempotency и native-boundary/UI state assertions. Native Go58/API36 sharing9/9 PASS с реальными Clipboard/chooser/HTTP/DB, intake memory seed и TECHNICIAN UI; screenshots reviewed. Full `.local/quality/20261027-211509-9f4dff61/`:790/790 app,88 Python, Prisma/lint/audit/builds/probe PASS;36 real TLS/container checks PASS. Failed runs сохранены, limiter/claim/security assertions не ослаблены. Initial/HMR REMOVE_ROUTES warning остаётся open, redirect candidate отменён/Stack.Protected unchanged; стабильный auth roundtrip не добавил новых warnings. Private evidence `.local/tmp/cx-04-20261027/`; подробности/ограничения docs/customer-links.md. Обычный push и exact remote SHA подтверждены; GitHub author/committer login=sarsennurasyll. Повторная проверка точного staged snapshot37/37 PASS.
- Commit SHA после выполнения: `62689133a0c73a890a7a134a82088c9c33c027c5`.
- Проверки: интеграционные для `intake` + `rotate` (RBAC, tenant, отзыв); unit для генерации текста и wa.me-URL.

**Критерии приёмки (полностью из источника):**
- [x] Создание заказа возвращает `tracking.url`, начинающийся с `PORTAL_ORIGIN`.
  - [x] `rotate` отзывает предыдущие токены (GET старого → 404) и выдаёт рабочий новый.
  - [x] TECHNICIAN получает 403 на `rotate`; чужая организация — 404.
  - [x] Текст WhatsApp не содержит внутренних заметок; телефон нормализован в цифры без `+`.
  - [x] При отсутствии WhatsApp на устройстве показывается «Поделиться» (fallback).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-04.

## CX-05. Абсолютная ссылка согласования и отправка

- Приоритет: P0. Фаза источника: 1.
- Зависимости A.1: CX-04.
- Модули: `services/api/src/modules/approvals/service.js`, `apps/mobile/src/repairs/*`, `approvals/service.js`, `apps/mobile/src/repairs/approvals.jsx`, `docs/openapi.json`.
- Статус: **VERIFIED**.
- Результат проверки: Воспроизведены3/3 failures относительного URL. Реализованы trusted absolute fragment URLs в issue/retry и reuse ShareLink; недоступный identity toggle удалён, backend fail-closed сохранён. Backend15/15, components/sharing14/14 и final full823/823 app +88 Python/Prisma/lint/audit/builds/probe PASS (.local/quality/20261028-124600-1d768785/). Review regression подтвердил raw capability в mutation cache; исправлено хранение только в mounted card, cache test PASS. Final native11/11 Go58/API36/read-only PASS (copy/chooser/no-consent/6 locale-theme); screenshots reviewed, .local/tmp/cx05-native-verified/. Startup/UI reader/Kazakh label failures сохранены; приложение не менялось ради их обхода. Physical/iOS/production не проверялись. Обычный feature commit 2aa7fac40c242b535445c6be0a9bcd7bf7305c0e опубликован: exact remote SHA/GitHub author+committer login sarsennurasyll подтверждены. Actions40672239631 SUCCESS:141 unit +389 integration +293 acceptance =823 app;88 Python/Prisma/lint/audit/Expo/Vite PASS. Evidence .local/quality/cx05-approval-links/.
- Commit SHA после выполнения: `2aa7fac40c242b535445c6be0a9bcd7bf7305c0e` (feature; exact remote/GitHub identity и CI подтверждены).
- Проверки: обновить существующие тесты согласования, которые проверяют формат `url`.

**Критерии приёмки (полностью из источника):**
- [x] URL абсолютный и открывает `apps/customer-web` `ApprovalPortal` (проверка формата: `/approval/<uuid>#<64 hex>`).
  - [x] Кнопки WhatsApp, «Поделиться» и «Скопировать» работают (unit-тест построения ссылки).
  - [x] Переключатель проверки личности отсутствует.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-05.

## CX-06. Надёжность: прокси, лимиты, логи ошибок, очистка

- Приоритет: P1. Фаза источника: 1.
- Зависимости A.1: CX-02.
- Модули: `services/api/src/config.js`, `app.js`, `server.js`, `services/api/src/modules/auth/*`, `services/api/src/app.js`, `auth/routes.js`, `services/api/src/modules/maintenance/cleanup.js`, `docs/SECURITY.md`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] За прокси с `TRUST_PROXY=1` два разных `X-Forwarded-For` имеют разные лимиты; без настройки — прежнее поведение.
  - [ ] 11 неудачных попыток с одного IP блокируют этот IP для этого email, но вход с другого IP работает.
  - [ ] Ошибка 500 логируется со stack и requestId; ответ клиенту не меняется.
  - [ ] Очистка удаляет только истёкшие записи (тест с фиксированным временем).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-06.

## CX-07. Глобальный поиск

- Приоритет: P0. Фаза источника: 1.
- Зависимости A.1: —.
- Модули: `services/api/src/config.js`, `app.js`, `server.js`, `services/api/prisma/schema.prisma`, `migrations/*`, `packages/shared/src/{index,presentation,client}.js`, `services/api/src/modules/search/{routes,service}.js`, `packages/shared/src/index.js`, `apps/mobile/src/search/*`, `apps/mobile/src/ui/SearchField.jsx`, `docs/openapi.json`.
- Статус: **VERIFIED**.
- Результат проверки: реализованы scoped SQL search, phone/order ambiguity, SQL masking TECHNICIAN, additive migration027 (5 GIN), mobile debounce/abort/results/history и staff QR→repair с прежней ACL. Full `.local/quality/20261028-114931-7ed40855/`:814/814 app,88 Python, Prisma/lint/audit/builds/probe PASS. Реальный10000-order EXPLAIN использует phone/serial indexes без forced planner. Native Go58/API36/read-only:20/20 search/6 locale-theme/tenant cases, затем Back defect воспроизведён и исправлен через прежний useBackAction, focused native4/4 и component10/10 PASS. Все screenshots просмотрены. System-app ANR startup attempts сохранены; app ANR/ошибки не скрывались, REMOVE_ROUTES0 в этом сеансе не считается окончательным исправлением старого warning. Physical phone/iOS/camera QR imaging/production не сертифицированы. Evidence `.local/tmp/cx-07-20261028/`, global-search.md. Обычная публикация/exact remote SHA и GitHub author/committer login sarsennurasyll подтверждены. CI bootstrap исправлен отдельным commit e6ad532d4897cda3693f7a91e1934967064bec1f; Actions40649697058 SUCCESS:136 unit +386 integration +293 acceptance=815 app,88 Python, audit/Expo/Vite PASS.
- Commit SHA после выполнения: `a473cb76d65d54106c0feee69406cdb8000ff5fd` (feature); `e6ad532d4897cda3693f7a91e1934967064bec1f` (CI).
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [x] Ввод последних 4 цифр телефона находит заказы клиента (интеграционный тест).
  - [x] `UST-2026-000142` и `142` находят заказ.
  - [x] TECHNICIAN не получает чужие заказы и клиентов; чужая организация — пусто.
  - [x] `EXPLAIN` поиска по телефону и серийному номеру использует индекс на данных 10 000 заказов (тест в `tests/performance`).
  - [x] Пустой и односимвольный текстовый запрос возвращает 400 или пустой результат без полного сканирования.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-07.

## CX-11. Политики организации и серверное исполнение правил

- Приоритет: P1. Фаза источника: 1.
- Зависимости A.1: —.
- Модули: `services/api/src/modules/organizations/service.js`, `services/api/src/modules/repairs/{service,workflow}.js`, `services/api/src/modules/approvals/service.js`, `services/api/src/modules/payments/service.js`, `services/api/prisma/schema.prisma`, `migrations/*`, `packages/shared/src/{index,presentation,client}.js`, `services/api/src/modules/repairs/{workflow,service}.js`, `approvals/*`, `organizations/service.js`, `payments/service.js`, `packages/shared/src/index.js`, `docs/invariants.md`, `docs/DECISIONS.md`, `docs/openapi.json`.
- Статус: **VERIFIED**.
- Результат проверки: strict policies/defaults PD-010, Organization→Repair approval/debt/QC guards и отдельный ManualApproval с current customerDecisionId по PD-011 реализованы. Real policy matrix30/manual11/races5; final full880/880 (152unit/435integration/293baseline),88 Python/Prisma/lint/audit/builds/HTTPDB PASS. Final Android API36 Go58:16/16, ru/kk/en × both themes, staff follow-up after REJECT, required debt reason, immutable history/audit, exact KZT/Almaty time. ADR-069; .local/quality/20261028-200545-c362ffcc/ и .local/tmp/cx11-native-final/. Ordinary publication/exact GitHub SHA confirmed; Actions40715732750 SUCCESS880 app/static quality/builds; iOS/physical/production не проверены.
- Commit SHA после выполнения: `e8cbac28cc6095febacb8e77b8db34a7e08b22af` (exact remote/GitHub identity confirmed; Actions40715732750 SUCCESS).
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [x] Матрица тестов «политика × переход × роль» (минимум 12 кейсов) на реальной БД.
  - [x] Устное согласие фиксирует автора, время, комментарий и версию сметы.
  - [x] Смена версии сметы после согласия снова блокирует `IN_REPAIR`.
  - [x] Существующие тесты переходов обновлены осознанно: изменение поведения описано в ADR.
  - [x] Конкурентный тест: смена политики и переход параллельно не нарушают инварианты (блокировка организации уже используется).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-11.

## CX-33. Приглашение сотрудника по ссылке

- Приоритет: P1. Фаза источника: 1.
- Зависимости A.1: CX-02.
- Модули: `services/api/src/modules/organizations/service.js`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Токен хранится хешем (как сейчас), срок 24 ч, одноразовый.
  - [ ] Повторное получение ссылки невозможно; только перевыпуск (старое приглашение отзывается).
  - [ ] Тесты: принятие новым и существующим аккаунтом, истечение, отзыв.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-33.

## CX-08. Составной endpoint приёма `POST /api/v1/intake`

- Приоритет: P0. Фаза источника: 2.
- Зависимости A.1: CX-04, CX-07.
- Модули: `services/api/src/modules/repairs/{service,workflow}.js`, `services/api/src/modules/payments/service.js`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Повтор запроса с тем же `requestId` возвращает тот же заказ и не создаёт дублей клиента, устройства и платежа.
  - [ ] Изменённое тело с тем же `requestId` → 409 `IDEMPOTENCY_CONFLICT`.
  - [ ] Существующий клиент по телефону переиспользуется; архивный → 409 `CUSTOMER_ARCHIVED`.
  - [ ] TECHNICIAN → 403.
  - [ ] Ошибка платежа откатывает всю транзакцию.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-08.

## CX-09. Экран приёма одним шагом (mobile)

- Приоритет: P0. Фаза источника: 2.
- Зависимости A.1: CX-08, CX-20, CX-21.
- Модули: `apps/mobile/src/repairs/*`, `apps/mobile/src/crm/*`, `apps/mobile/src/intake/*`, `Intake`, `Picker`, `src/repairs/screen.jsx`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Unit-тест модели формы (обязательные поля: телефон или имя, устройство, неисправность).
  - [ ] Повторное нажатие «Принять» при сетевой ошибке использует тот же `requestId`.
  - [ ] Все строки на ru, kk и en; тёмная тема; нет технических подписей.
  - [ ] Ручная проверка на устройстве: медиана приёма нового клиента ≤ 60 сек (зафиксировать в отчёте как ручную метрику).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-09.

## CX-10. Документы из приложения: квитанция и акт выдачи

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-01, CX-04.
- Модули: `services/api/src/modules/documents/{service,pdf}.js`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Тест извлечения текста PDF (pdfjs уже в devDependencies): нет строк другого языка в документе `kk`.
  - [ ] QR декодируется (`jsqr` уже в devDependencies) в `PORTAL_ORIGIN/tracking/<token>`.
  - [ ] SHA-256 сохраняется и проверяется (как сейчас).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-10.

## CX-12. Автопереходы статусов

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-11.
- Модули: `services/api/src/modules/repairs/{service,workflow}.js`, `services/api/src/modules/diagnostics/service.js`, `services/api/src/modules/estimates/service.js`, `services/api/src/modules/approvals/service.js`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Тесты: диагноз из `ACCEPTED`; отправка сметы из `DIAGNOSIS`; отказ при неверном статусе; права TECHNICIAN (может отправить смету, если `technicianCanEstimate`).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-12.

## CX-13. Гарантия и повторное обращение

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-08, CX-11.
- Модули: `services/api/src/modules/repairs/{service,workflow}.js`, `services/api/prisma/schema.prisma`, `migrations/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Гарантия создаётся один раз (идемпотентно при повторном запросе выдачи).
  - [ ] Предупреждение при приёме по устройству с действующей гарантией; без него — после истечения.
  - [ ] Tenant-изоляция связи заказов (чужой `warrantyOfRepairId` → 404).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-13.

## CX-14. Поток «Выдать»

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-11, CX-13.
- Модули: `services/api/src/modules/repairs/{service,workflow}.js`, `services/api/src/modules/payments/service.js`, `services/api/src/modules/documents/{service,pdf}.js`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Повтор `requestId` не дублирует платёж и гарантию.
  - [ ] Политика `forbid` при долге → 409 и ничего не записывается.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-14.

## CX-15. Шаблоны услуг, неисправностей и сообщений

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: —.
- Модули: `services/api/src/modules/estimates/service.js`, `services/api/prisma/schema.prisma`, `migrations/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Плейсхолдеры экранируются; неизвестные остаются как есть.
  - [ ] Шаблоны изолированы по организации.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-15.

## CX-16. Простые детали заказа

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-11.
- Модули: `services/api/src/modules/inventory/*`, `stock-movements/*`, `services/api/prisma/schema.prisma`, `migrations/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Без склада складские таблицы не изменяются.
  - [ ] Со складом остатки и резервы согласованы со сверкой (`reports/reconciliation-query.js`).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-16.

## CX-17. «Деньги» за период

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: —.
- Модули: `services/api/src/modules/reports/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Тест на границе суток Asia/Almaty: платёж в 23:30 по Алматы — в этом же дне.
  - [ ] Сумма по дням периода = итог за период.
  - [ ] Существующий lifetime-отчёт не меняет значения.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-17.

## CX-18. Ролевые дашборды

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-17, CX-20.
- Модули: `services/api/src/modules/reports/*`, `apps/mobile/app/**`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] TECHNICIAN не получает денежные агрегаты (403 на owner и admin).
  - [ ] Агрегаты совпадают с отчётами CX-17 на тех же данных.
  - [ ] Не более 6 SQL-запросов на дашборд (тест query count).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-18.

## CX-19. Редизайн клиентского портала

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-04, CX-13.
- Модули: `services/api/src/modules/public/service.js`, `apps/customer-web/src/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Тест сервера: приватная работа отсутствует в ответе портала.
  - [ ] Проверка доступности (axe или playwright): нет нарушений контраста и уровня заголовков.
  - [ ] Снимки экрана ru/kk, light/dark, 390 px и 1280 px (существующий скрипт `docs/audit/scripts/portal-browser.py` как основа).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-19.

## CX-20. Дизайн-токены

- Приоритет: P0. Фаза источника: 2.
- Зависимости A.1: —.
- Модули: `packages/shared/src/{index,presentation,client}.js`, `apps/mobile/src/ui/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Unit-тест: все пары text/bg из таблиц контраста ≥ 4.5:1, `border.strong` ≥ 3:1 (функция расчёта контраста в тесте).
  - [ ] `npm run lint` проходит.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-20.

## CX-21. Базовые компоненты дизайн-системы

- Приоритет: P0. Фаза источника: 2.
- Зависимости A.1: CX-20.
- Модули: `apps/mobile/src/ui/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Unit-тесты рендера ключевых компонентов (react-test-renderer или @testing-library/react-native — добавить devDependency), включая accessibility-свойства.
  - [ ] Старый `Button` и `Label` сохраняют API до завершения миграции экранов (адаптеры).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-21.

## CX-22. `OrderCard` и новые списки заказов

- Приоритет: P0. Фаза источника: 2.
- Зависимости A.1: CX-21.
- Модули: `services/api/src/modules/repairs/{service,workflow}.js`, `apps/mobile/src/repairs/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Тест query count для `workspace` на 30 заказов: фиксированное число запросов.
  - [ ] TECHNICIAN не получает `debtMinor` и полный телефон.
  - [ ] Скролл 200 заказов без пропуска кадров на бюджетном Android (ручная проверка, отметить в отчёте).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-22.

## CX-23. Карточка заказа

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-21, CX-12.
- Модули: `services/api/src/modules/repairs/{service,workflow}.js`, `apps/mobile/src/repairs/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] При `blockedBy: 'APPROVAL_REQUIRED'` кнопка неактивна и показывает причину.
  - [ ] `STATUS_CONFLICT` → автообновление и toast.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-23.

## CX-24. Ролевая навигация, вход и регистрация

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-21.
- Модули: `apps/mobile/src/crm/*`, `apps/mobile/app/**`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Для каждой роли тест: набор табов соответствует матрице.
  - [ ] Экран входа: одна primary-кнопка «Войти».

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-24.

## CX-26. Форматирование и тексты ошибок

- Приоритет: P0. Фаза источника: 2.
- Зависимости A.1: —.
- Модули: `packages/shared/src/{index,presentation,client}.js`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Unit-тесты форматтеров (границы суток, kk-формы).
  - [ ] Поиск по словарям: нет подстрок `ISO`, `тиын`, `minor` в пользовательских текстах (тест).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-26.

## CX-27. Фото: сжатие, серия, метки, портал

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-01.
- Модули: `services/api/src/modules/attachments/storage.js`, `services/api/prisma/schema.prisma`, `migrations/*`, `apps/mobile/src/repairs/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Размер загружаемого файла уменьшается (unit на функции подготовки).
  - [ ] Существующая серверная нормализация `sharp` не меняется.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-27.

## CX-36. Expo push для сотрудников (P2, Phase 4)

- Приоритет: P2. Фаза источника: 4.
- Зависимости A.1: CX-03.
- Модули: `services/api/src/modules/auth/mail.js`, `notifications/adapters.js`, `services/api/src/modules/notifications/*`.
- Статус: **DEFERRED**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Без токена — честный `UNCONFIGURED`.
  - [ ] Токены изолированы по участнику; отзыв при деактивации.
  - [ ] Тест адаптера с моком HTTP (разрешено для внешних адаптеров по `AGENTS.md`).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-36.

## CX-39. Склад как модуль

- Приоритет: P2. Фаза источника: 2.
- Зависимости A.1: CX-11, CX-16.
- Модули: `services/api/src/modules/inventory/*`, `stock-movements/*`.
- Статус: **DEFERRED**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.
- Уточнение в исходной карточке: CX-11 (`inventoryEnabled`), CX-16. Расхождение не разрешать молча.

**Критерии приёмки (полностью из источника):**
- [ ] Переключение модуля не изменяет данные.
  - [ ] Серверные endpoints склада продолжают проверять роли.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-39.

## CX-25. Офлайн-кеш и очередь отправки

- Приоритет: P2. Фаза источника: 3.
- Зависимости A.1: CX-08.
- Модули: apps/mobile/src/auth/runtime.js; apps/mobile/src/repairs (offline queue planned).
- Статус: **DEFERRED**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Unit: очередь не дублирует `requestId`; при 409 `IDEMPOTENCY_CONFLICT` элемент помечается ошибкой, а не повторяется бесконечно.
  - [ ] Платежи офлайн недоступны.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-25.

## CX-28. Продуктовая аналитика без ПДн

- Приоритет: P1. Фаза источника: 3.
- Зависимости A.1: CX-02.
- Модули: `services/api/prisma/schema.prisma`, `migrations/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Тест: событие с полем `phone` отклоняется.
  - [ ] WCR считается по определению из [раздела 22.1](#s22).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-28.

## CX-29. Экспорт CSV

- Приоритет: P1. Фаза источника: 3.
- Зависимости A.1: —.
- Модули: services/api/src/modules/{customers,repairs,payments} (export layer planned).
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Только своя организация.
  - [ ] Открывается в Excel без «кракозябр» (тест на BOM и кодировку).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-29.

## CX-30. Технический спайк: Expo web для стойки

- Приоритет: P1. Фаза источника: 2.
- Зависимости A.1: CX-21.
- Модули: `services/api/src/modules/auth/*`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Прототип: вход, список заказов, карточка в браузере на 1280 px.
  - [ ] ADR с измерениями (время первой отрисовки, плавность прокрутки).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-30.

## CX-31. Веб для стойки: 5 экранов

- Приоритет: P1. Фаза источника: 5.
- Зависимости A.1: CX-30, CX-09, CX-14, CX-18, CX-22, CX-23.
- Модули: apps/mobile (web candidate); services/api; staff web workspace TBD by CX-30.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.
- Уточнение в исходной карточке: CX-30 (положительный), CX-09, CX-14, CX-18, CX-22, CX-23. Расхождение не разрешать молча.

**Критерии приёмки (полностью из источника):**
- [ ] Playwright-сценарий «приём → выдача» в Chromium.
  - [ ] Доступность клавиатурой (Tab-порядок, фокус-кольцо `focus.ring`).

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-31.

## CX-32. Онбординг

- Приоритет: P1. Фаза источника: 3.
- Зависимости A.1: CX-15.
- Модули: `apps/mobile/app/**`.
- Статус: **PENDING**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Пропуск шагов не блокирует работу.
  - [ ] Повторный вход не показывает онбординг.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-32.

## CX-34. Тарифы и лимиты

- Приоритет: P1. Фаза источника: 5.
- Зависимости A.1: CX-28.
- Модули: `services/api/prisma/schema.prisma`, `migrations/*`.
- Статус: **DEFERRED**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Тесты лимитов и `READ_ONLY` (экспорт и чтение работают).
  - [ ] Ни один лимит не удаляет данные.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-34.

## CX-35. Импорт клиентов и устройств из CSV/Excel

- Приоритет: P2. Фаза источника: 5.
- Зависимости A.1: —.
- Модули: services/api/src/modules/{customers,devices} (import layer planned).
- Статус: **DEFERRED**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Файл на 5 000 строк обрабатывается без таймаута (фоновая задача).
  - [ ] Повторный импорт не создаёт дублей.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-35.

## CX-37. Подсветка «не забирают» и «ждёт ответа»

- Приоритет: P2. Фаза источника: 4.
- Зависимости A.1: CX-15, CX-18.
- Модули: services/api/src/modules/repairs; apps/mobile/src/repairs (attention flags).
- Статус: **DEFERRED**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Корректный расчёт дней в часовом поясе мастерской.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-37.

## CX-38. Снижение нагрузки синхронизации

- Приоритет: P2. Фаза источника: 6.
- Зависимости A.1: CX-36.
- Модули: `services/api/src/modules/synchronization/*`.
- Статус: **DEFERRED**.
- Результат проверки: целиком не проверена; existing/partial implementation сверяется перед началом.
- Commit SHA после выполнения: —.
- Проверки: acceptance ниже, behavioral tests owning modules и cumulative gates из ROADMAP.

**Критерии приёмки (полностью из источника):**
- [ ] Idle-нагрузка ≤ 1 SQL в секунду на 50 соединений (тест на основе `tests/performance/socket-dispatcher.js`).
  - [ ] Отзыв сессии по-прежнему отключает сокет.

Полные требования, контекст и вне рамок: [исходное приложение A](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#appendix-a), CX-38.
