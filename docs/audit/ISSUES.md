# UstaDesk — реестр независимого аудита

Commit `227f16ade84cdce891e1d779a9868d8ffeb6f1f7`, 24.10.2026. Код приложения не исправлялся. Critical и подтверждённого обхода tenant isolation в выполненных проверках не обнаружено. Это не доказательство отсутствия иных уязвимостей. Severity ниже относится к UstaDesk; vendor severity зависимостей указана отдельно.

| ID | Severity | Статус | Проблема |
|---|---|---|---|
| AUD-001 | Medium | Reproduced | S3 delete и отзыв Attachment не атомарны |
| AUD-002 | Medium | Reproduced | SMTP outage раскрывает существование email |
| AUD-003 | Medium | Reproduced | Непригодный JWT secret совместим с зелёным health |
| AUD-004 | Medium | Reproduced | Новый заказ без назначения не отправляет sync hint |
| AUD-005 | Medium | Measured | Финансовый отчёт загружает всю историю в память |
| AUD-006 | Medium | Measured | Idle Socket.IO: около 9 SQL/сек на соединение |
| AUD-007 | Medium | Visually confirmed | Фильтры и формы вытесняют рабочие данные |
| AUD-008 | Medium | Visually confirmed | Auth-контент пересекается со status bar |
| AUD-009 | Low | Reproduced | Язык и тема сбрасываются после перезапуска |
| AUD-010 | Low | Visually confirmed | ISO timestamps и enum PDF остаются в UI |
| AUD-011 | Medium | Confirmed inventory | Не закрыты vendor High/Moderate dependency findings |
| AUD-012 | Low | Reproduced | Установленное дерево npm имеет invalid AJV peer |
| AUD-013 | Medium | Reproduced | Три OpenAPI path не совпадают с реальными URL |
| GAP-001 | Medium | Measured test gap | Существующие suites почти не исполняют UI |

## AUD-001 — несогласованный отзыв фотографии

- **Источник/причина:** `services/api/src/modules/attachments/service.js:60–68`: physical delete на строке 63 выполняется до повторной авторизации и фиксации revokedAt/AuditLog.
- **Repro:** `scripts/security-extra.mjs` создаёт отдельное audit-фото. Wrapper реального S3 adapter удаляет bytes, затем отзывает отдельную audit-сессию перед второй проверкой доступа. БД и auth реальные; тест управляет моментом внешнего удаления.
- **Expected / actual:** согласованное состояние или durable pending-delete / HTTP 401, `revokedAt=null`, подписанный GET объекта 404. Воспроизведено окно между внешним эффектом и commit, а не случайный production crash.
- **Последствия:** broken link/неточная история при abort транзакции или отзыве доступа. Повтор с действующим доступом может завершить отзыв, но устойчивого состояния операции нет.
- **Исправление:** логический отзыв + deletion outbox в одной transaction; idempotent physical deletion после commit, retry/retention. Учесть срок уже выданных presigned URL.
- **Validation:** fault injection до/после commit/delete, повтор и restart worker; активные записи имеют bytes, отозванные не доступны через API. Audit-объект после проверки восстановлен; пользовательские данные не затронуты.

## AUD-002 — email oracle при SMTP outage

- **Источник/причина:** `services/api/src/modules/auth/service.js:136–151`, `auth/mail.js:17–27`: отправка и её ошибка существуют только для найденного пользователя.
- **Repro:** реальный Express/Prisma, mailer на недоступном loopback port 1; POST forgot-password для существующего и отсутствующего синтетических `@example.test` адресов.
- **Expected / actual:** одинаковая внешняя политика ответа / 503 для существующего, 202 для отсутствующего.
- **Последствия:** перечисление аккаунтов во время SMTP outage; не захват аккаунта. Rate limit ограничивает объём, но не устраняет oracle.
- **Исправление:** единый accepted response и recovery outbox либо единый outage response без проверки email; сохранить expiry/hash/revocation reset tokens.
- **Validation:** одинаковые status/body для known/unknown email при healthy/unconfigured/unavailable SMTP, реальная локальная доставка и безопасные retry.

## AUD-003 — обязательный JWT secret не валидируется на startup

- **Источник/причина:** `services/api/src/config.js:2–15`, `server.js:12–17`; проверка длины отложена до `auth/service.js:16–18`.
- **Repro:** тот же createApp с реальной выделенной БД и коротким audit-secret. parseEnv также не отклоняет этот env.
- **Expected / actual:** fail-fast startup/readiness / health 200, login существующего тестового пользователя 500. Секрет в ответ не попадает.
- **Последствия:** API считается готовым, а вход/регистрация недоступны. DB-only health документирован; дефектом является отсутствие проверки обязательной конфигурации при старте.
- **Исправление:** startup validation JWT secret без вывода значения; отдельно определить liveness/readiness и S3/SMTP status.
- **Validation:** missing/short secret не позволяет начать слушать порт; пригодный env проходит login/health.

## AUD-004 — неполное обновление списка заказов

- **Источник/причина:** `services/api/src/modules/repairs/service.js:164–167`, `synchronization/socket.js:34–46`: intake пишет event только назначенному мастеру; sync читает только inbox events получателя.
- **Repro:** второй реальный Socket.IO клиент владельца получил sync:ready; администратор создаёт unassigned заказ; несколько poll cycles и проверка persisted outbox (`scripts/reliability.mjs`).
- **Expected / actual:** разрешённые сотрудники получают invalidation / RepairOrder сохранён, NotificationEvent по нему 0, hints за 3.2 сек 0. По коду последующие polls не обнаружат заказ без другого события.
- **Последствия:** online-клиент показывает старый список до ручного refresh/reconnect/foreground или другого события. Доказан конкретно unassigned intake, а не каждый вид mutations.
- **Исправление:** tenant/domain change outbox с авторизованными invalidations отдельно от пользовательского inbox.
- **Validation:** два клиента одной организации и чужой клиент; intake/assignment/unassignment/status/work/payment; разрешённые caches обновляются, чужим данные не передаются.

## AUD-005 — финансовый отчёт материализует всю историю

- **Источник/причина:** `services/api/src/modules/reports/service.js:27–39`; reconciliation на строках 42–47 также загружает все movements выбранных items. FindMany с nested ledgers агрегируется в JS.
- **Repro:** `scripts/performance.mjs`: отдельная организация, 0/100/1000 заказов, 15 warm samples, реальная БД.
- **Expected / actual:** ограниченный memory/data budget / p50 4.40 → 12.48 → 92.16 мс, p95 на 1000 — 269.70 мс; за 15 samples heap delta около +10 MB, что не является retained-memory/leak измерением.
- **Последствия:** рост latency/memory и длительности transactions. На 1000 заказов отказа нет; миллионы не тестировались.
- **Исправление:** SQL aggregates/проверенная read model, bounded filters без изменения delivered-revenue accounting.
- **Validation:** совпадение итогов payment/refund/discount/cancellation, tenant isolation, большая ledger history и query/memory budgets.

## AUD-006 — SQL polling на каждое idle-соединение

- **Источник/причина:** `services/api/src/modules/synchronization/socket.js:29–55`: auth до/после чтения событий, interval 1000ms на socket.
- **Repro:** отдельный real Socket.IO server, 5 клиентов; после warmup — 5 секунд без writes, Prisma query events.
- **Expected / actual:** известный приемлемый budget / 225 SQL за ~5 сек = 45 SQL/сек, около 9 на соединение/сек.
- **Последствия:** сотрудники увеличивают DB load даже без изменений. Экстраполяция на 1000 клиентов не является load test.
- **Исправление:** общий dispatcher/change feed; сохранить live membership, revocation и tenant boundaries.
- **Validation:** idle QPS, fanout, revocation latency/reconnect на 5/100/1000 соединений, negative cross-tenant tests.

## AUD-007 — рабочая навигация перегружена последовательными блоками

- **Источник:** `apps/mobile/src/repairs/screen.jsx:55–65`, `repairs/workplace.jsx:39–57`, `app/(protected)/more.jsx:10–21`.
- **Repro/evidence:** открыть orders/detail/more в Pixel_6 API36: `assets/screenshots/android-orders-filters.png`, `android-orders-list.png`, `android-order-reverse-*.png`, `android-more-scroll-5.png`.
- **Expected / actual:** список/основные действия доступны сразу / первый экран заполнен поиском и полноширинными фильтрами; карточка выводит все workflow/payment/parts/diagnostic/estimate/photo блоки подряд; preferences находятся после сотрудников и inbox.
- **Причина/последствия:** отсутствие отдельной навигации/сворачивания, одинаковая иерархия кнопок; лишние жесты, сложная работа одной рукой. Это UX-дефект относительно ТЗ, не потеря данных.
- **Исправление:** compact filters, sticky create, секции/подэкраны карточки и отдельные настройки, с сохранением permissions/retry keys.
- **Validation:** жесты до списка/платежа/диагностики на 360–412dp, keyboard/font scale, roles/locales и usability tasks.

## AUD-008 — отсутствует safe area на auth-экранах

- **Источник/причина:** `apps/mobile/src/ui/kit.jsx:18–20`, `app/login.jsx:19`: padding вместо системных insets; защищённые Tabs имеют header, login — нет.
- **Repro/evidence:** реальные `assets/screenshots/android-login.png`, `android-register-validation.png`; UIAutomator показывает начало UstaDesk на y=52 в области status bar Android API36.
- **Expected / actual:** контент ниже системных inset / заголовок пересекается с часами/значками. Круглая Tools — Expo Go, не дефект UstaDesk.
- **Последствия:** плохая читаемость auth-экрана, особенно с cutout/font scale.
- **Исправление:** SafeAreaView/insets и согласованный StatusBar для root/auth.
- **Validation:** API35/36, cutout, light/dark, registration/errors/keyboard и standalone build.

## AUD-009 — несохранённые preferences

- **Источник/причина:** `apps/mobile/src/preferences.js:9–13`: locale/theme только в памяти Zustand.
- **Repro:** выбрать English + Dark, войти техником, force-stop только Expo Go в отдельном read-only AVD, повторно открыть проект.
- **Expected / actual:** выбранные настройки сохранены / SecureStore identity техника восстановилась, UI вернулся на ru/system (`android-cold-restart.png`).
- **Последствия:** пользователь каждый запуск настраивает язык/тему заново.
- **Исправление:** persist только locale/theme с валидацией; не помещать туда токены.
- **Validation:** cold start, invalid persisted values, ru/kk/en и system theme; отдельно standalone build.

## AUD-010 — технические значения вместо пользовательского форматирования

- **Источник:** `apps/customer-web/src/main.jsx:43,46`, `apps/mobile/src/repairs/workplace.jsx:48`, `repairs/payments.jsx:38`; session date в `auth/access-panel.jsx` использует system locale.
- **Repro/evidence:** portal ru/kk/en screenshots: raw ISO `...T...Z`, PDF `DELIVERY (ru)`; native history — ISO и UUID сотрудника.
- **Expected / actual:** locale/timezone dates, название документа и сотрудника / technical values, неудобные переносы на узком экране.
- **Причина/последствия:** нет общих presentation formatters; локализация и читаемость неполны. Суммы tiyn на mobile явно подписаны; арифметическая ошибка не доказана.
- **Исправление:** formatters + document dictionary, display names; сохранять точные server timestamps. Более удобный KZT display рекомендован.
- **Validation:** ru/kk/en, Asia/Almaty/UTC, long values, unknown enum fallback.

## AUD-011 — dependency findings требуют решения

- **Источник/repro:** исходный `package-lock.json`, `npm audit --json`: 0 critical, 8 high, 3 moderate, exit 1. Версии/цепочки/эксплуатационные условия — [SECURITY_AUDIT.md](SECURITY_AUDIT.md).
- **Expected / actual:** принятый dependency risk до реальных данных / четыре исходных advisory отражаются в 11 package findings с родителями. Это не 11 подтверждённых exploits.
- **Причина/последствия:** уязвимые transitive versions в Expo/Prisma/router; tooling/code signing/parser risks. Компрометация Express JWT не доказана.
- **Исправление:** совместимые upstream upgrades или проверенные overrides; у node-forge advisory patched version пока нет. Документировать решение, не применять audit fix --force.
- **Validation:** audit/tree, Expo native/build, Prisma migrations/generate, regression suite; не считать major downgrade/upgrade автоматически безопасным.

## AUD-012 — invalid AJV peer

- **Источник/repro:** mobile `@hookform/resolvers@5.9.2`, lockfile, `npm ls --all --json`/`npm ls ajv --all`: ELSPROBLEMS, ожидается AJV ^8.12.0, доступен 6.15.0.
- **Expected / actual:** корректное дерево / invalid peer. Native zod login работал; его поломка не воспроизведена. Отдельный manifests/lockfile `npm ci --ignore-scripts --dry-run --offline` прошёл, что не равнозначно полноценному clean install/build.
- **Причина/последствия:** неоднозначное разрешение peer dependency; fragility tooling/установки, без подтверждённого текущего runtime failure.
- **Исправление:** согласовать peer/версию resolver с zod adapter, не заменять AJV6 ESLint глобально.
- **Validation:** отдельная clean install, npm ls без invalid, forms/lint/build.

## AUD-013 — три неверных URL в OpenAPI

- **Источник:** `docs/openapi.json:6529,6556,6604`, `services/api/src/app.js:43`.
- **Repro:** `scripts/api-inventory.mjs`, `scripts/api-faults.mjs`. Root/path/operation servers, добавляющих prefix, нет.
- **Expected / actual:** paths соответствуют `/api/v1/...` / tracking portal, его file subroute и portal-files PATCH записаны без prefix. Documented tracking URL даёт 404, фактический — 200. 88 registered pairs, 88 operations, совпадают 85.
- **Причина/последствия:** неоднородные paths; generated clients/интеграции получат 404. Действующие mobile/portal callers используют правильный URL.
- **Исправление:** исправить три paths и добавить route inventory contract test; убрать stale statements о нереализованном portal/API в `docs/api-contract.md:16–20`.
- **Validation:** 88/88 normalized matches и реальные HTTP calls клиентов.

## GAP-001 — ограниченное исполнение UI в существующих tests

- **Источник/repro:** Node environment `vitest.config.js:4–8`, task-03-03/task-04-04 и SSR portal notices; V8 coverage со всеми app source includes.
- **Expected / actual:** защита пользовательского поведения / API lines 99.27%, branches 92.74%; mobile lines 24.75%, branches 18.00%; portal lines 26.25%, branches 23.66%.
- **Причина/последствия:** tests моделей/контрактов не равны execution экранов; 355 PASS не обнаружили safe area, preferences и realtime gap. Это измеренный test gap, не самостоятельный runtime defect.
- **Исправление:** browser interaction и native smoke suites login→CRM→repair→payment, roles/offline/restart, конкретные regression tests.
- **Validation:** новые тесты падают на найденных дефектах до fix. Все 5 выполненных in-memory workflow/payment mutants существующие scoped tests обнаружили — сильная сторона backend suites.

## Potential Issues — не считать подтверждёнными дефектами

| ID | Severity | Наблюдение/источник | Подтверждение и возможное действие |
|---|---|---|---|
| POT-001 | Medium | Auth до tenant lock в payments/service.js:42–48 и repairs/service.js:144–151 | Детерминированный role-revocation race и принятая семантика in-flight writes; при необходимости recheck после lock. Обход здесь не воспроизведён |
| POT-002 | Medium | notifications/scheduled.js:6–21 обходит все tenants/items под Organization lock; worker.js:73–81 — одна задача за tick | Измерить большой backlog, lock wait, delivery throughput; capacity failure не воспроизведён |
| POT-003 | Medium | Нет production RPO/RTO и доказательства DB+S3 backup при непрерывных writes; docs/OPERATIONS.md:57–75 | Согласованный off-host backup/restore с partial failures/retention; успешный quiescent drill не заменяет это |
| POT-004 | Low | Vite HTML без CSP/frame-ancestors; apps/customer-web/vite.config.js:2–4 | Проверить конечный reverse proxy/TLS/framing config, который ещё не развёрнут; API headers уже защищены |

Expo push, WhatsApp LINK_ONLY и дополнительная проверка личности — известные честно не настроенные интеграции. Standalone Android, физическая камера, release permissions и production deployment остаются непроверенными.
