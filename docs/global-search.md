# Глобальный поиск — CX-07 VERIFIED

Feature commit `a473cb76d65d54106c0feee69406cdb8000ff5fd`, CI fix `e6ad532d4897cda3693f7a91e1934967064bec1f`
опубликованы; exact remote SHA и GitHub identity sarsennurasyll подтверждены.
Local full814/814 +88 Python и native20+4 PASS. После исправления PGDG bootstrap
Actions40649697058 SUCCESS:815 app (136 unit/386 integration/293 acceptance),
88 Python, audit и Expo/Vite builds. Private evidence .local/quality/cx07-ci-pgdg/.
Первый Actions40648239161 failed до тестов; ошибочный запуск сохранён.
Код поиска не входил в отдельную публикацию CX-04.

GET `/api/v1/search?q=&limit=` возвращает `{data:{repairs,customers,devices}}`.
Shared schema ограничивает q200 символами, limit1..10/default10 и запрещает
пустой/односимвольный текст. Числовой order suffix1..6 разрешён;4..6 одновременно
проверяет телефон. Форматированный телефон использует прежний normalizePhone,
15 цифр без плюса — IMEI, полный UST-year-number — exact order, остальное — текст.
SQL LIKE metacharacters экранируются как literal, все значения параметризованы.

RepeatableRead tx сама аутентифицирует live session/membership. Tenant никогда
не берётся из query. Каждый UNION branch и relation join tenant-scoped. TECHNICIAN
видит только assigned repairs, customer.phone маскируется в SQL до последних4,
оба CRM массива пусты, как прежний admin-only CRM policy. Ответ не содержит notes,
email, fingerprints, tokens, totals или storage keys. Активные заказы выше закрытых,
затем acceptedAtDESC/idASC; максимум10 на группу. Архивный CRM сохраняется для поиска
истории ремонтов, помечается archivedAt, без автоматического изменения данных.

Migration027 offline schema→schema добавляет Customer name/phone и Device
serialNumber/model/manufacturer GIN pg_trgm. Прежние SQL не меняются. На test_run
schema с10000 заказами/клиентами/устройствами EXPLAIN ANALYZE исполняет тот же
query factory, что HTTP: phone index0.373ms, serial index1.159ms, по одной строке.
Это единичные local measurements, не production latency claim; enable_seqscan=on,
forced planner flags отсутствуют. GIN pending list flush/ANALYZE — только fixture.
SQL count3 для admin, результаты bounded при limit1/10. Нет Node materialization
всех candidate rows или per-order queries.

Mobile: отдельный экран из Orders,300ms debounce; новый input сбрасывает active
query key сразу, TanStack/Axios AbortSignal отменяет старый запрос. Cache keys
включают organization/member/role; logout/switch очищают session cache, repair sync
invalidates search текущего tenant. Переход к карточке сохраняет поисковый текст
в Orders state. CRM results раскрывают прежнюю history, оттуда открывают ремонт.
Все ru/kk/en и обе темы используют прежний UI kit. Loading/offline/error/retry/empty
отдельны, transport errors не показываются напрямую.

Сканер переиспользует только protected `ustadesk:document:<uuid>` locator.
GET /documents/:id для admin дополнительно возвращает repairOrderId; storage URL,
snapshot/PII или public capability не раскрываются. ACL прежняя: TECHNICIAN403,
foreign404. UI scanner скрыт от техника; duplicate frames fenced, blur/unmount
aborts request, stale response не открывает карточку. Реальное Camera QR imaging
ещё не проверено; component event не объявляется physical scan proof.

Evidence: `.local/tmp/cx-07-20261027/` и `.local/tmp/cx-07-performance/`.
before8/8 failed404; backend-first7/8 (неверное ожидание logout204 вместо documented200).
backend-performance13/13 PASS; mobile-backend18/19, только слишком ранний component
render assertion до Query notify timeout. components-after9/9 PASS после ожидания
реального notify; добавлены stale scanner/public QR regressions. Прежние проверки
доступа/лимиты не ослаблялись. Full baseline и native ещё не запускались.


## Проверка на Android 2026-10-28 и Back regression

Первый cumulative `.local/quality/20261028-111757-e82925d4/`813/813 app +88 Python,
Prisma/lint/audit/builds/HTTP-DB probe PASS. Owned Pixel_6/API36/read-only/Go58.0.5:
`.local/tmp/cx-07-20261028/native/baseline20/`20/20 PASS; все6 locale/theme screenshots
и owner/error/technician/foreign screens просмотрены. Затем отдельный hardware
Back probe воспроизвёл переход на Home вместо закрытия search. Новый screen
переиспользует useBackAction(true,onClose), без изменения auth guards или Router.
`back-components.json`10/10 и `after-search-back-results.json`4/4 PASS: first Back
закрывает IME, следующий возвращает список, Back из detail сохраняет query, а
в другой вкладке обработчик поиска не перехватывает navigation. SQL/queries/UI
layout не менялись. Повтор полного gate запущен после остановки своих процессов.

Перед native assertions были2 failed environment attempts: Digital Wellbeing,
затем System UI ANR; screenshots/package checks сохранены в attempt*/. SDK58
intro/menu закрыты обычными Continue/Close после recovery только своих system
dialogs. UstaDesk/Expo Go ANR не скрывался. adb install host timeout120s сохранён,
но Android завершил ту же установку; версия подтверждена, reinstall не делался.
В фактическом native/Back/HMR сеансе REMOVE_ROUTES0 и app errors0; прежний dev
warning не объявлен окончательно устранённым. Физический телефон/iOS/QR imaging
и production не проверялись. Реальных сообщений/платежей/deployment не было.


Финальный cumulative после Back fix: `.local/quality/20261028-114931-7ed40855/`,
814/814 app,118 suites,0 skipped;88 Python, Prisma validate/generate, lint, critical
audit, Android export, portal build и независимый HTTP/DB probe PASS.4 High/0 Critical
сохраняются в прежнем dependency stack, SECURITY.md. Native fixture/Metro/owned
read-only emulator остановлены с exit0, тестовые данные/volumes сохранены.
