# UstaDesk — проверка безопасности 09-02

Область: локальные REST/PostgreSQL/S3/Mailpit и Socket.IO, текущая реализация.
Это self-review с исполняемыми регрессиями, не независимый аудит и не
подтверждение готовности production. Прямые идентификаторы, tenant/role из
body/query и handshake, чужие вложенные ID, bearer/refresh/public capabilities,
поисковый текст и загружаемые байты считаются недоверенными.

## Проверенные границы

- Tracking/portal (ADR-060): staff issue/revoke/visibility use pinned transaction
  auth/ReadCommitted after scoped Repair lock before effects or revoke receipts.
  Public bytes after S3 require one fresh capability+file relation check for
  token/order/tenant/scope/expiry/revoke and current opt-in/photo revocation;
  denied requests get404 before PDF integrity errors. Valid corrupt PDF stays503.
  List/details recheck capability after reads; basic view rechecks actual expiry
  after lookup. No storage-spanning SQL or public consent side effects. Later
  revoke cannot retract admitted bytes. Evidence: audit/REMEDIATION_25.md.

- Private files (ADR-059): photo upload/revoke используют pinned transaction
  auth/ReadCommitted после scoped Repair lock. Photo URL выдаётся после повторной
  ACL проверки по завершении storage signing/setup; прежние60s URLs не отзываются
  этим исправлением. PDF create проверяет admin после capture и Organization wait.
  PDF bytes после S3 GET проходят live pinned admin checks до/после audit insert
  в ReadCommitted; auth denial после FK wait откатывает audit без выдачи bytes.
  Реальные HTTP/PG/S3 и loopback delay proxy: audit/REMEDIATION_24.md. No SQL
  spans storage/rendering; snapshot/compensation/durable deletion сохранены.

- Diagnosis/estimate/approval (ADR-058): private auth и данные используют один
  transaction connection; post-lock create/issue pin user/member/tenant, revoke
  повторно проверяет live admin session после Repair lock до receipt/effect.
  Assigned TECHNICIAN по-прежнему может создавать диагностику/смету. Все пять
  writes, включая customer capability decision, явно ReadCommitted: snapshot
  waits возвращают актуальный404/409 или original retry receipt без SQL500.
  Pool1, чужой tenant, queued session/role changes и decision/revoke races:
  audit/REMEDIATION_23.md. Public GET остаётся read-only и не даёт согласия.

- CRM writes (ADR-057): create/update/archive клиентов и устройств проверяют
  live session/active OWNER или ADMINISTRATOR и pinned user/member/tenant через
  transaction client после Organization lock, явно ReadCommitted. Queued logout,
  deactivation и downgrade не меняют данные; archive replay требует свежего
  доступа. Блокировка также сериализует смену клиента устройства с intake:
  existing repair history даёт409 DEVICE_HAS_REPAIRS до UPDATE, composite FK
  остаётся финальной защитой. Это admission point, а не отмена уже допущенного
  запроса при позднем revoke. Реальные HTTP/PG cases: audit/REMEDIATION_22.md.

- Organization owner writes/accept (ADR-056): current session, active membership
  и source user/member/tenant rechecked внутри ReadCommitted после Organization
  wait, до settings/target member/invitation/email effects или token consumption.
  Реальные queued logout/switch/expiry cases не создают/не отзывают приглашения,
  не меняют чужие роли/сессии и не расходуют token. Existing account из другой
  source organization и anonymous new account остаются допустимыми при корректном
  proof. Late revoke после final admission не отменяет транзакцию. Scope/evidence:
  audit/REMEDIATION_21.md; остальные helpers не объявляются проверенными этим fix.

- Auth (`modules/auth/service.js`): HS256 + issuer/audience/type/expiry;
  Session и active membership читаются из БД при запросе, роль не берётся из JWT.
  Refresh хранится хешем, rotation/reuse сериализованы User lock; reuse
  коммитит отзыв до 401. Logout/session revoke, switch и password reset
  лишают старую сессию доступа. Регрессии: task-02-02, task-02-03, task-09-02.
- Tenant/RBAC: OWNER/ADMINISTRATOR работают в подтверждённой организации;
  TECHNICIAN видит назначенные ремонты и не получает финансы/CRM/admin права.
  Scoped lookup предшествует чтению/изменению вложенных ресурсов; composite
  tenant FK страхуют связи. Проверены foreign read/write и неизменность чужой
  записи, forged organizationId, актуальная смена роли: task-09-02.
  Полный набор доменных ACL: task-03–08 и stage acceptance, цикл двух
  организаций: task-09-01. Это тесты конкретных путей, не формальное доказательство
  отсутствия всех возможных race conditions.
- Financial POSTs (ADR-052): payment/refund/discount повторно проверяют persisted
  session/active membership/role через transaction client после Organization и
  Repair locks. Первая проверка предшествует private refund lookup, вторая —
  replay/write. Real HTTP/DB race tests подтверждают403 после committed downgrade,
  401 после deactivation/logout во время ожидания и отсутствие ledger/audit effects.
  Уже авторизованная последней проверкой транзакция может завершиться при более
  позднем отзыве сессии; async cancellation не обещается. Другие mutation modules
  не объявляются проверенными этим исправлением. audit/REMEDIATION_17.md.
- Stock/catalog/intake POSTs (ADR-053): движения склада, создание позиции/
  поставщика и приёмка заказа reauthorize после Organization lock в ReadCommitted
  через transaction client. Отозванный queued request не меняет carrying value,
  остатки, справочники, номер заказа, status history или audit. Реальные FK wait
  также учитываются: catalog insert раньше мог ждать владельца уже после auth.
  Same-key replay требует свежего доступа. Audit/REMEDIATION_18.md; reservations
  follow-up — ADR-054, journal mutation follow-up — ADR-055 ниже.
- Reservations (ADR-054): auth после обоих locks использует тот же transaction
  client, session/active membership и pinned tenant/actor. ReadCommitted повторно
  проверяет assigned-order scope после ожидания. Unassignment даёт404 без effect,
  session revoke —401 до lookup/replay/write; assigned TECHNICIAN остаётся разрешён.
  На старом коде snapshot races давали SQL40001/HTTP500 с rollback, а не доказанный
  unauthorized commit. Pool1 давал P2028/500; оба сбоя исправлены без сокрытия SQL
  errors. Negative и positive independent DB tests: audit/REMEDIATION_19.md.
- Journal mutations (ADR-055): transition/work/assignment authenticate через
  transaction client до scoped lookup и после Repair lock wait, pin tenant/actor,
  Root ReadCommitted читает текущие role/assignment/status. Pool1 и foreign
  requests больше не дают P2028/500; snapshot waits дают domain404/409 без
  underlying SQL errors. Logout/inactive и актуальные ограничения TECHNICIAN
  проверены без изменения policy. Другие module lock helpers не объявляются
  проверенными этим изменением. Audit/REMEDIATION_20.md.
- SQL: raw queries в API — Prisma tagged templates с bind parameters;
  пользовательская сортировка ограничена shared Zod. Нет Unsafe raw query calls.
  task-09-02 сохраняет и ищет SQL/markup payload как данные, проверяет чужой
  поиск. Portal main.jsx/approval.jsx используют React text children, без
  innerHTML/dangerouslySetInnerHTML; file URLs строятся из scoped ID.
  Проверка React escaping выполнена server renderer, браузерный exploit-тест
  не выполнялся. Текст не следует превращать в HTML при будущих изменениях.
- Abuse: PostgreSQL fixed-window limits разделяются процессами; ключи identity
  хешируются, forwarded IP не доверяется. Login: 10/email и 300/IP/15 минут;
  malformed auth тоже ограничен. Tracking: 120/IP/мин; approvals имеют свой
  лимит. task-09-02 проверяет 11-й login через новый app instance; task-07-01
  проверяет исчерпание public IP quota. Это не общий anti-DDoS слой.
- CORS: REST не выдаёт Access-Control-Allow-Origin/Allow-Credentials, включая
  preflight и ошибки; portal использует существующий same-origin /api proxy,
  native bearer не зависит от CORS. Нет cookie auth. CORS не заменяет RBAC
  и не запрещает небраузерные запросы. Socket credentials и комнаты проверяет
  сервер независимо от Origin.
- Файлы (`modules/attachments`, `documents`, `public`): 8 MiB raw limit,
  MIME/decode validation и JPEG re-encode удаляют исходные метаданные.
  Private S3, случайные object keys, live tenant/assignment ACL до выдачи
  presigned GET (60 секунд). Уже выданная ссылка остаётся capability до TTL;
  logout/смена роли не отзывает подпись S3 мгновенно. Attachment revoke удаляет
  bytes; public file proxy перепроверяет tracking expiry/revoke и opt-in
  customerVisible. PDF download требует live admin scope, проверяет digest.
  Регрессии task-04-03, task-07-02/03/04, stage-07. Не выдавать presigned URL
  за capability с мгновенным отзывом membership.
- Tracking и approval раздельны: random hash-at-rest токены, expiry/revoke/scope;
  публичные projections — allowlist без заметок, контактов клиента и actors.
  GET не принимает решение; approval привязан к версии и явному POST с retry
  key. Tracking не разрешает платежи. task-05-03/04, task-07-01/03/04 и 09-02.
- Socket (`modules/synchronization/socket.js`): проверенный principal назначает
  tenant/role/member rooms, client subscribe/emit запрещены. Выдача hints только
  recipient scoped, перепроверка auth перед отправкой; expiry timer и poll
  отключают revoke/switch/inactive/role change. task-08-03 проверяет forged
  handshake/rooms, отсутствие foreign hints и disconnect; task-08-04 — resync.

## Исправления

REST ранее не задавал общие nosniff/CSP/referrer/frame headers, а /auth/me и
некоторые приватные ответы не имели общей no-store политики. Теперь middleware
в app.js ставит их до binary/JSON parsers и всех маршрутов, включая ошибки.
CSP ограничивает API responses; это не CSP HTML-хостинга portal.
Контракты body/status и native/portal callers сохранены. task-09-02 проверяет
headers на health, unauthorized, missing route, malformed JSON и CORS preflight.

Pino redact дополнен JWT_ACCESS_SECRET, S3_SECRET_ACCESS_KEY, SMTP_PASSWORD,
authorization/cookie вложенного объекта и req.headers["x-approval-token"].
Последний capability прежде не маскировался при структурированном логировании
headers. task-09-02 проверяет настоящий JSON Pino output. Текущие runtime callers
пишут только фиксированные code/message и порт; запросы, ENV, URL capabilities,
ошибки SDK и body целиком не логируются. Redact paths не универсальный PII scrubber:
не передавать произвольные вложенные payload или секреты в message строках.

## Dependency audit

Команда: `npm audit --json` (полный dependency tree, включая dev), 24.10.2026.
Первый результат: 14 записей — 2 critical, 8 high, 4 moderate, exit 1.
Critical chain: Vitest 3.2.7 → tinypool 1.1.1, prototype-pollution → RCE
(GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr).
Обновлён прямой dev dependency Vitest до ^4.1.12 и lockfile; эта версия не
использует tinypool, также обновляет @vitest/mocker. При этом обновлении Vitest
overrides/allowlists и подавление audit не применялись.

До dependency remediation: 11 записей — 0 critical, 8 high, 3 moderate, exit 1.
`npm audit --audit-level=critical` должен пройти, но это не означает нулевой audit.
Состояние цепочек (актуальный итог remediation ниже):

| Цепочка | Finding / область | Следующее действие |
|---|---|---|
| Expo CLI → node-forge | GHSA-86w9-cpqp-85rv, high; RSA verification, локальные signing tools; registry предлагает только 1.4.0 | Дождаться исправления и обновить согласованный Expo SDK; signing/upload не выполняется |
| Expo CLI → Zod 3 | GHSA-mrhx-c7xc-m3w5, high; oversized collection memory; app/shared Zod уже 4.6.7 | Обновить CLI в совместимом SDK, проверить export; не форсировать Zod 4 на caller Zod 3 |
| Prisma config → deepmerge-ts | GHSA-ggr8-5vv4-36mx, high; recursive config merge | Исправлено scoped override 7.1.5→8.0.2 только для config 6.19.3, ADR-038; реальные config/CLI и cycle regressions |
| Expo Router → query-string → decode-uri-component | GHSA-vcc3-ghjq-m6fr, moderate; malformed percent decoding DoS | Согласованное обновление Router/SDK и malformed-link/device регрессия |

Транзитивные родительские записи учтены в числе 11. Предлагаемый npm force fix
включает смену major Prisma/Expo; он не применялся автоматически. High findings
не объявляются устранёнными на основании недостижимости из текущего REST.
Raw audit JSON и независимые gate logs сохраняются только в workspace tmp,
не в Git. Registry failure должен давать failure, не вымышленный audit success.

## Dependency peer remediation (24.10.2026)

AUD-012: явный mobile dev dependency AJV 8.20.0 удовлетворяет optional peer
@hookform/resolvers; ESLint сохраняет AJV 6.15.0. Нет global override или
legacy-peer-deps. Zod остаётся adapter форм; clean npm ci / npm ls и реальные
RHF/Zod contracts проверены отдельно. ADR-037, docs/audit/REMEDIATION_02.md.
Повторный полный npm audit после этого изменения: те же 11 записей, 8 high и
3 moderate, 0 critical, exit 1. Исправление peer graph не устраняет AUD-011 и
не является принятием остаточного security risk.

## Dependency security remediation (24.10.2026)

Prisma CLI/config 6.19.3: scoped root override deepmerge-ts 7.1.5 → 8.0.2,
ADR-038. [Advisory GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx)
исправлен начиная с 8.0.0. Bounded child reproducer больше не получает RangeError;
реальные Prisma config loader/CLI tests проходят. CLI/client major не меняется.
Изменение вне заявленного parent range поэтому закреплено точной версией, с
проверками и описанием Map/API breaking changes; это не allowlist для scanner.

Полный npm audit после исправления: **8 записей, 5 high, 3 moderate, 0 critical,
exit 1**. Ушли deepmerge-ts и две родительские записи Prisma/config; это одна
устранённая первичная vulnerability, не три независимых exploits. AUD-011
исправлен частично; оставшиеся риски не приняты и не исключены из audit:

- node-forge: в [GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv)
  patched version не указан; registry latest 1.4.0 остаётся affected. Signing,
  OTA/upload и недоверенные сертификаты в этой локальной работе не используются.
  Нужен upstream fix и проверка цепочки Expo signing перед её использованием.
- Expo CLI 55.0.37 использует Zod ^3.25.76, [fix для collection exhaustion](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)
  опубликован в 4.6.6. Zod 4 на приложение/API уже установлен; глобальный override
  не подтверждает совместимость CLI/MCP schema consumers. Нужен согласованный
  upstream CLI/SDK upgrade; непроверенная замена major не применяется.
- Expo Router 55.0.18 → query-string 7.1.3 (CJS) → decode-uri-component 0.2.2.
  [Исправление](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr) начинается с 0.5.0
  (ESM). Изолированный реальный npm fixture с 0.5.1 ломает обычный query parse:
  TypeError/decodeComponent is not a function. Override в проект не добавлен.
  Нужен совместимый Router/SDK upgrade с native deep-link regression. В этом
  блоке публичный Expo server не запускался; при дальнейшей отладке ограничить
  listener localhost. Это ограничение exposure, не исправление decoder.

В том блоке проверялась установленная SDK55/CLI/Router цепочка
55.0.32/55.0.37/55.0.18. Это исторический результат, текущая повторная проверка
25.10.2026 и обновлённая матрица описаны ниже. Принятия остаточного риска/
production допуска этим нет. Исторические результаты: audit/REMEDIATION_03.md.

## Router URI dependency remediation (25.10.2026)

AUD-011 исправлен ещё частично: Expo/Router58 удаляют legacy query-string и
decode-uri-component из application dependency graph. Реальный старый parser
на malformed percent input6146 bytes не завершился за2s в bounded child process.
Новый Router использует URL/URLSearchParams и safe URI decoding; реальные codecs
проходят проверку malformed sequences до32768 octets, arrays/null/Unicode и
external-vs-internal links. Нет decoder override, allowlist или локальной копии
upstream с выдуманной patched version. [Advisory GHSA-vcc3-ghjq-m6fr](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr).

Последовательный55→56→57→58 upgrade сопровождался Expo version check и Android
export на каждой матрице. Expo58.0.19, Router58.0.26, RN0.88.0, React/DOM19.3.0;
portal и root test renderer согласованы с mobile, Doctor20/20 без suppressions.
SSR test действительно монтирует mobile hooks через root renderer; native tests
работают в owned read-only Pixel_6 API36 с официальным Expo Go58.0.5. Детали,
failed attempts и фактические gates: ADR-050, audit/REMEDIATION_15.md.

Полный npm audit: **5 high,0 moderate,0 critical; exit1**. Исчезли3 записи одной
первичной URI vulnerability и её родителей, не три независимых vulnerabilities.
`npm audit --audit-level=critical` остаётся exit0. Остаток не принят и не скрыт:

- node-forge1.4.0 и @expo/code-signing-certificates остаются в Expo CLI58.1.15.
  [Advisory](https://github.com/advisories/GHSA-86w9-cpqp-85rv) всё ещё не указывает
  patched release; registry latest1.4.0. Внешние signing/OTA/upload не выполнялись.
- CLI58.1.15 по-прежнему требует Zod^3.25.76; patched4.6.6+ установлен в app/API,
  но не объявляется совместимой заменой CLI Zod3 без проверки его consumers.
  [Advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5). Родительские CLI/
  expo High записи также остаются. Это две первичные проблемы, пять npm записей.

Standalone Android/iOS и production не сертифицированы. SDK58 platform minimums
и build tools изменились; см. navigation.md. Отдельный PostgreSQL SIGSEGV из
предыдущего full run не считается исправленным: повтор8 migrations не воспроизвёл
сбой, core dump отсутствует. Данные/volumes и конфигурация сервера не менялись.

## Expo CLI Zod compatibility gate (25.10.2026)

CLI58.1.15 напрямую использует Zod3 только в DevTools descriptor/schema builder.
В изолированном fixture scoped Zod4.6.7 override проходит пять реальных CLI
consumer tests, export и Doctor. Однако реальный @expo/mcp-tunnel0.2.3 и0.2.4
сериализует эти схемы через Zod3/zod-to-json-schema: весь `parameters` исчезает
из JSON Schema. Это воспроизведено offline registerTool, без start/connect и
внешней отправки. Один transport stub этого дефекта не обнаруживает.

**Override отвергнут**, package.json/package-lock.json восстановлены побайтно к
проверенному исходному snapshot. Финальный полный audit остаётся5 High/0 Critical,
exit1; candidate4 High не считается исправлением. Нет suppressions, fake package
versions, локального vendor patch или добавления MCP в зависимости приложения.
App/API по-прежнему используют Zod4.6.7. ADR-051, audit/REMEDIATION_16.md.

Новый tests/compat/expo-mcp-schema.mjs требует реальный MCP package из отдельного
workspace fixture и проверяет enum, required/type/description/strictness исходной
команды после настоящей serialization. Пять Vitest tests исполняют настоящие
CLI classes и Node child; transport boundary изолирован только в одном из них.
Будущий CLI/Zod upgrade должен пройти оба вида проверок, не только audit/export.

Upstream [patch a0ebf97](https://github.com/colinhacks/zod/commit/a0ebf970f2d752e5f58527cd2942ff48be4f46bd)
меняет v4 size gates для ограниченных array/set/map. Он не добавляет верхний
лимит неограниченным схемам и не исправляет legacy v3 внутри пакета Zod4.
Нельзя подменять require на zod/v3 и объявлять vulnerability устранённой лишь
из-за номера npm package. CLI High остаётся открытым до совместимого исправления.

## Повторный dependency gate (27.10.2026)

Текущий full local gate `.local/quality/20261027-145431-ac737f2b/` получил4 High,
0 Critical; `npm audit --audit-level=critical` exit0. В отчёте остаются node-forge,
legacy Zod3 и его Expo/CLI parents. package.json/package-lock.json в CX-01 не
менялись: отличие числа npm записей от отчёта25.10 не является исправлением этих
двух первичных проблем. Исторические результаты выше сохранены, suppressions и
несовместимый Zod4 override не применялись.

## Ограничения

Safe-artifacts/secret scanner, cumulative tests/builds и независимые HTTP gates
фиксируются в docs/stages/09.md. Production HTTPS/reverse proxy/static headers,
внешние сервисы, device/native и browser penetration testing не проверялись.
Backup/restore и operations относятся к 09-04. Внешние уведомления не отправлялись;
SMTP/S3 по умолчанию local; remote S3 требует opt-in вне production и HTTPS/privacy
gates в production; remote SMTP — explicit authenticated TLS, notification delivery
ещё и NOTIFICATIONS_EXTERNAL_ENABLED=true (ADR-063, integrations.md). Expo честно
UNCONFIGURED, WhatsApp LINK_ONLY. Внешняя инфраструктура здесь не сертифицирована.
