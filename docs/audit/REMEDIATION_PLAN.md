# UstaDesk — план устранения замечаний

Исходный audit commit: `227f16ade84cdce891e1d779a9868d8ffeb6f1f7`. Это план следующего, отдельно разрешённого этапа исправлений. Во время аудита production-код, миграции, runner и Git journals не менялись; публикация не выполнялась.

## Порядок и критерии

| Очередь | Работа | Критерий завершения |
|---|---|---|
| 1 | AUD-001: logical attachment revoke + durable S3 deletion | Crash/abort/revoke/retry/restart tests; нет active metadata без bytes; атомарный audit/outbox; privacy и presigned expiry не ухудшены |
| 2 | AUD-002/003: recovery response policy и JWT startup validation | Known/unknown email неразличимы при SMTP outage; missing/short secret fail-fast; healthy auth и reset lifecycle проходят |
| 3 | AUD-004: domain invalidation для intake и согласованная матрица events | Два клиента получают нужные изменения intake/assignment/status, третий tenant ничего; REST остаётся authority |
| 4 | AUD-013/012: OpenAPI и dependency graph hygiene | 88/88 route operations совпадают; npm ls без invalid peer; isolated clean install/forms/lint/build проходят |
| 5 | AUD-011: совместимое remediation зависимостей | Обновлённый audit и документированный reachability/risk decision по каждому остаточному finding; SDK/Prisma regression; нет слепых major overrides |
| 6 | AUD-007/008: рабочая mobile navigation и safe area | Основной список/действия доступны без длинного фильтр-потока; auth не пересекает insets; keyboard/cutout/locales/roles tests |
| 7 | AUD-009/010: persistence и presentation | Locale/theme переживают cold start; dates/document labels локализованы; точная KZT↔tiyn конверсия без float errors |
| 8 | AUD-005/006 и POT-002: измеренная capacity | Financial aggregates без полной материализации; измеренный socket/worker budget, preserved tenant/revocation/money semantics |
| 9 | GAP-001/POT-001/003: regressions и operational readiness | Native/browser interaction suites, authorization races, согласованный DB+S3 restore с partial failure/RPO/RTO |

Severity и очередь различаются: Medium consistency/security дефекты могут быть обязательными до реальных данных, даже если не являются Critical exploit.

## До пилота с реальными клиентами

1. Исправить consistency/recovery/startup/realtime defects и повторить их repro. Проверить первоначальный reviewed snapshot приложения отдельно от новых changes; не редактировать runner transaction state для имитации успеха.
2. Принять совместимое решение по vendor High/Moderate dependencies. У node-forge advisory на дату проверки patched version не указан; не обещать, что один npm upgrade устранит всё. Ограниченное исключение требует владельца, срока, reachability и compensating controls, а не фразы «это devDependency».
3. Подготовить standalone Android preview build; пройти cold/warm start, biometric/lock screen/secure-store policy, camera/gallery/QR, permission denial/retry, foreground/background, access expiry, refresh/revocation, offline/resume на физическом Android. Пользователю во время первичного аудита не требовалось выполнять это самому; пункт остаётся для следующего release gate.
4. Настроить конечную эксплуатационную среду: TLS, reverse proxy и доверенная IP policy, private DB/S3, least-privilege credentials, readiness/alerts. В текущем аудите ничего не деплоилось.
5. Выбрать владельца backup, RPO/RTO, encrypted off-host retention и повторяемый совместный DB/object-store restore. Локальный quiescent drill прошёл; непрерывные writes/partial snapshots ещё не подтверждены.
6. Согласовать с пилотной мастерской фактические ограничения: ручной Kaspi, отсутствующие внешние Expo/WhatsApp отправки, локальная email delivery, отсутствие дополнительной identity verification/юридической электронной подписи. Не обещать эти функции как подключённые.

До этих пунктов допустима локальная демонстрация и тестовый пилот на синтетических данных. Запуск с реальными клиентами на audited commit не рекомендован.

## Обязательные regression gates каждого исправления

Начать с теста на конкретный дефект, убедиться, что он падает на исходном commit, затем исправить owning module. Запускать related task suites и cumulative355tests, lint, Prisma validate/generate/additive migrations при изменении schema, Android export и portal build. Сохранить real DB/HTTP, foreign-tenant denial, stock concurrency, payment/refund idempotency и lost-response replay. Не заменять их mocks/строками PASS.

Перед публикацией — независимая diff/secrets/history проверка, безопасный branch workflow только через доверенный runner, точный remote SHA. Текущий аудит не выполнял commit/push, force/reset/merge и не даёт разрешения на deployment.

## После исправлений

Повторить независимый бизнес-цикл и fixtures производительности на тех же условиях. Сравнить query count/latency/memory, а не только общий test count. Выполнить новую оценку native UI и опубликовать release limitations. Закрывать issue только с новым commit SHA и сохранённым проверяемым evidence; не заменять этот исходный отчёт утверждением об успехе без проверки.
