# UstaDesk — проверка безопасности 09-02

Область: локальные REST/PostgreSQL/S3/Mailpit и Socket.IO, текущая реализация.
Это self-review с исполняемыми регрессиями, не независимый аудит и не
подтверждение готовности production. Прямые идентификаторы, tenant/role из
body/query и handshake, чужие вложенные ID, bearer/refresh/public capabilities,
поисковый текст и загружаемые байты считаются недоверенными.

## Проверенные границы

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
использует tinypool, также обновляет @vitest/mocker. Overrides/allowlists и
подавление audit не применялись.

Повторный полный audit: 11 записей — 0 critical, 8 high, 3 moderate, exit 1.
`npm audit --audit-level=critical` должен пройти, но это не означает нулевой audit.
Оставшиеся findings явно открыты:

| Цепочка | Finding / область | Следующее действие |
|---|---|---|
| Expo CLI → node-forge | GHSA-86w9-cpqp-85rv, high; RSA verification, локальные signing tools; registry предлагает только 1.4.0 | Дождаться исправления и обновить согласованный Expo SDK; signing/upload не выполняется |
| Expo CLI → Zod 3 | GHSA-mrhx-c7xc-m3w5, high; oversized collection memory; app/shared Zod уже 4.6.7 | Обновить CLI в совместимом SDK, проверить export; не форсировать Zod 4 на caller Zod 3 |
| Prisma config → deepmerge-ts 7 | GHSA-ggr8-5vv4-36mx, high; recursive config merge | Совместимое обновление Prisma CLI/client, validate/deploy и полная регрессия; runtime config задаётся локально |
| Expo Router → query-string → decode-uri-component | GHSA-vcc3-ghjq-m6fr, moderate; malformed percent decoding DoS | Согласованное обновление Router/SDK и malformed-link/device регрессия |

Транзитивные родительские записи учтены в числе 11. Предлагаемый npm force fix
включает смену major Prisma/Expo; он не применялся автоматически. High findings
не объявляются устранёнными на основании недостижимости из текущего REST.
Raw audit JSON и независимые gate logs сохраняются только в workspace tmp,
не в Git. Registry failure должен давать failure, не вымышленный audit success.

## Ограничения

Safe-artifacts/secret scanner, cumulative tests/builds и независимые HTTP gates
фиксируются в docs/stages/09.md. Production HTTPS/reverse proxy/static headers,
внешние сервисы, device/native и browser penetration testing не проверялись.
Backup/restore и operations относятся к 09-04. Внешние уведомления не отправлялись;
SMTP/S3 ограничены loopback, Expo честно UNCONFIGURED, WhatsApp LINK_ONLY.
