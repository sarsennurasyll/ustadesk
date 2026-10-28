# UstaDesk — стабильные API-договорённости

Audit remediation (ADR-034/035/036): attachment DELETE возвращает прежние
{id,revoked:true} после logical revoke + audit + durable deletion job, не после
physical S3 delete. Idempotent scoped retry; новые signing/public reads запрещены
сразу, старый presigned URL живёт максимум прежние 60s или до удаления bytes.
Recovery 202 означает только accepted: lookup/SMTP off-response, failure code только
оператору, MAIL_UNCONFIGURED/RECOVERY_BUSY → одинаковые 503 для любого email.
Socket intake hints: kind STATUS, topics ['repairs'], opaque eventId может быть
RepairOrder.id; scope как workspace, без создания inbox notification.

Documents: POST /documents {repairOrderId,type,locale?,requestId?} → 201 data
{id,type,locale,createdAt}; GET /documents/{id}/download → PDF attachment.
Оба endpoint требуют live OWNER/ADMINISTRATOR и tenant scope, чужой ID → 404.
RequestId retry возвращает исходный snapshot; изменённый payload → 409.
Нет diagnosis/estimate source → 409; испорченный storage PDF → 503.
Organization settings принимают optional nullable requisites (max 2000);
ответ включает requisites только если они заданы. docs/documents.md, OpenAPI.

Реализованы shared `healthResponseSchema` (strict status/database),
`apiErrorSchema` (code/message) и `foundationErrorCodeSchema` наряду с
role/locale/money/pagination schemas. Error code envelope допускает будущие
domain codes; foundation enum описывает только существующие ошибки.
`@ustadesk/shared/client`: createApiClient(origin), apiBaseUrl, fetchHealth(client).
Mobile wrapper сохраняет EXPO_PUBLIC_API_URL и default client; portal manifest
подключает shared; React/Vite portal реализован и использует same-origin
`/api/v1/public/tracking/...`, см. docs/customer-portal.md и ADR-028/029.

Реализованы GET /health и REST-модули auth/organizations, CRM/devices, repairs,
diagnostics/estimates/approvals, inventory/payments/reports, documents/public portal
и notifications. Полный перечень method/path — docs/openapi.json; соответствие
mounted Express routes и реальные portal/file URLs проверяет
tests/integration/openapi-contract.test.js. Health остаётся вне `/api/v1`.
Исходные baseline endpoint/body/status contracts: docs/archive/legacy-development/IMPLEMENTATION_PLAN.md,
разделы «Обязательные инженерные контракты» и «Контракты независимого HTTP probe».
Проверяющий код: scripts/quality/probe.py. Не менять его под реализацию.

- HTTP REST: no-store, nosniff, no-referrer, CSP default-src/frame-ancestors/base-uri none, X-Frame-Options DENY; включая parser errors и uploads. CORS grants отсутствуют; portal использует same-origin /api proxy.
- REST base: /api/v1; health: /health с реальной проверкой PostgreSQL.
- Ответы: data либо error с code/message; список — data.items с pagination.
- Роли OWNER/ADMINISTRATOR/TECHNICIAN; tenant принадлежит подтверждённому membership.
- Деньги KZT в целых минимальных единицах; 10000 = 100.00 ₸.
- Idempotency-Key и conflict semantics обязательны для stock/payment операций по плану.
- Public tracking — allowlist полей, отдельная capability от явного approval challenge.
- Tracking реализован: POST /repairs/{id}/tracking-links {expiresInDays?:1..30},
  201 {data:{token,url}}; DELETE /repairs/{id}/tracking-links/{token} → 204,
  повтор 204. OWNER/ADMINISTRATOR, live tenant. POST всегда новая ссылка.
  GET /public/tracking/{token} → data {orderNumber,status,device:{type,manufacturer,model}}.
  Guess/expired/revoked/wrong scope → 404; 120/IP/min → 429, no-store/no-referrer.
  Абсолютный url PORTAL_ORIGIN/tracking/{token} с CX-04 (доверенный origin из ENV);
  React/Vite UI реализован. ADR-026/066, OpenAPI, customer-links.md.
  GET /public/tracking/{token}/portal: прежняя проекция + estimate/null (строки tiyn,
  version/expiresAt/approved/items), photos [{id}], documents [{id,type,locale}].
  GET /public/tracking/{token}/portal/{photos|documents}/{fileId}: private bytes,
  live scope/expiry/revoke/opt-in, no-store/no-referrer/nosniff, PDF SHA-256.
  PATCH /repairs/{id}/portal-files/{photos|documents}/{fileId} {visible:boolean}:
  tenant OWNER/ADMINISTRATOR, nested file check + atomic audit; default private.
  Полное содержимое PDF доступно только после явной публикации. ADR-028.
- docs/openapi.json описывает GET /health: 200 {status:"ok",database:"ok"}, 503 error DATABASE_UNAVAILABLE.
- Неизвестный маршрут: 404 NOT_FOUND; malformed JSON: 400 INVALID_JSON; payload >1 MiB: 413 PAYLOAD_TOO_LARGE.
- Health — публичная проверка без tenant данных; Organization create — только register,
  settings/members/invitations — отдельные scoped endpoints.
- Mobile `src/api/client.js` использует origin из EXPO_PUBLIC_API_URL, Axios timeout
  10 секунд и GET /health без /api/v1; проверяет оба поля status/database.
  Новых endpoints в 01-03 нет; адреса emulator/device описаны в navigation.md.

Перед изменением контракта найти его потребителей: mobile API client/screens,
customer portal, shared Zod schemas, task/stage suites и independent probe. Если
изменение противоречит защищённому контракту, остановиться с конкретным blocker,
не менять verifier. Не дублировать всю таблицу endpoints в этом индексе; добавлять
только новые принятые договорённости и ссылки на затронутые OpenAPI paths/решения.

Identity wire schemas: shared registerSchema/loginSchema (strict whitelist).
Точные request/response/status: OpenAPI paths /api/v1/auth/* и /organizations/{id}.
Email lowercase; register duplicate → 409 EMAIL_EXISTS, invalid body → 400
VALIDATION_ERROR, bad credentials/session → 401 UNAUTHORIZED. Me возвращает
{data:{user,organization,membership}} без hashes. Tenant query/header не меняет scope.
Access JWT 15 минут; opaque refresh сохраняется digest, rotation/reuse отзывает
всю сессию. Реализованы /auth/refresh, /auth/sessions, /auth/sessions/{id},
/auth/logout, /auth/forgot-password и /auth/reset-password. Точные wire schemas,
статусы и pagination — OpenAPI; retry/revoke/rate-limit/SMTP semantics — docs/auth.md.

Organization API: GET /auth/organizations (own active memberships), POST
/auth/switch-organization (verified membership; replaces session), GET/PATCH
/organizations/{id}/settings, GET /organizations/{id}/members, PATCH
/organizations/{id}/members/{memberId}, POST /organizations/{id}/invitations,
DELETE /organizations/{id}/invitations/{invitationId}, POST /invitations/accept.
ADR-056: owner mutations recheck live session/active OWNER and pinned source
user/member/tenant after Organization lock, before settings/member/invitation
effects or invitation email. Root transaction явно ReadCommitted, даже при другом
connection default. Logout/switch/expiry до этой проверки →401 без business effects.
Existing-account acceptance повторно проверяет live original source-session
context и matching email после destination lock до token consumption/membership.
Source organization может отличаться от destination: prior target membership не
требуется. Anonymous new-account capability flow сохраняется. Поздний revoke после
final admission не отменяет уже допущенную транзакцию; wire schemas прежние.
Точные роли, тела, ответы и retry/error semantics — OpenAPI и docs/stages/02.md,
ADR-012. OWNER управляет; ADMINISTRATOR читает members; TECHNICIAN читает settings.
Новый invitee создаёт аккаунт при accept и затем login; существующий подтверждает
email своей Bearer session. Токен не возвращается через API. Settings locale
ru/kk/en не меняет wire error codes; UI переводит стабильные codes.

Tracking/portal admission (ADR-060): issue/revoke/visibility use transaction-bound
admin auth and pinned member/tenant after scoped Repair lock in ReadCommitted,
before receipt/lookup/effect. Logout/inactive →401, downgrade →403. Portal list/
details recheck the original live capability after reads. File proxy after S3 GET
uses one fresh capability+file relation filter (same token/order/tenant/scope,
expiry/revoke, current opt-in and non-revoked photo) before bytes. Invalid/private
→404 before integrity errors; a valid corrupted PDF still →503 DOCUMENT_UNAVAILABLE.
Expiry is checked after database awaits, including basic tracking view. No wire/
TTL/limiter/retry or consent changes; later revoke cannot retract admitted bytes.

Mobile consumer: src/auth/session.js использует /auth/me до показа protected routes,
один refresh на параллельные 401 и максимум один повтор запроса. Refresh 401 очищает
identity/vault/cache; сетевой сбой сохраняет credentials для retry. Logout очищает
устройство даже при неподтверждённом server revoke и показывает предупреждение.
Server API не изменён; OpenAPI 0.2.4 уточняет mobile refresh/logout semantics.

CRM: /api/v1/customers GET/POST, /customers/:id GET/PATCH/DELETE (архив). OWNER/ADMINISTRATOR; TECHNICIAN 403. Tenant из membership, чужой ID 404. Shared customerCreate/Update/List schemas. List: data.items/pagination, search name/email/phone, sortBy name/createdAt/updatedAt + id, sortOrder, archived false/true/all. Телефон KZ 8/7 → +7, международный +digits; неоднозначные локальные номера отклоняются. POST/PATCH: data.warnings DUPLICATE_PHONE/count внутри tenant, включая архив, без merge. POST при повторе создаёт запись; DELETE повторяем, PATCH архива 409 CUSTOMER_ARCHIVED. Notes только во внутреннем API. См. OpenAPI.

Devices: /api/v1/devices GET/POST, /devices/{id} GET/PATCH/DELETE. Shared deviceCreate/Update/List schemas; OWNER/ADMINISTRATOR, TECHNICIAN 403. Manufacturer/model/type обязательны, serialNumber optional/null; customerId UUID того же tenant. Foreign IDs/association 404, archived customer association 409 CUSTOMER_ARCHIVED, PATCH archived device 409 DEVICE_ARCHIVED. List customerId/search (manufacturer/model/type/serialNumber), sortBy model/createdAt/updatedAt, stable id tie-break, pagination и archived как customers. DELETE сохраняет запись и связь, повтор возвращает прежний archivedAt; POST создаёт при каждом повторе. Архив клиента не удаляет устройства. OpenAPI содержит точные wire schemas.

CRM writes (ADR-057): POST/PATCH/DELETE клиентов и устройств повторно проверяют
live session, active OWNER/ADMINISTRATOR и исходный user/member/tenant через
transaction connection после Organization lock. Root transaction явно ReadCommitted;
отозванная сессия/неактивное membership дают401, понижение до TECHNICIAN —403,
до private lookup, возврата прежнего архива или записи. Поздний revoke после
final admission не отменяет допущенную транзакцию. Device PATCH со сменой customerId
при наличии любого RepairOrder возвращает409 DEVICE_HAS_REPAIRS без изменения
устройства/заказов. Исправление обычных полей с прежним клиентом и смена клиента
до первого ремонта разрешены. Intake и смена клиента используют общий tenant lock;
composite FK сохраняется, чужие/архивные association checks остаются прежними.

CRM history: GET /api/v1/customers/{id}/history и /devices/{id}/history возвращают
{data:{items:[{id,number,status,acceptedAt,reportedIssue}]}}: последние 100 реальных
заказов по acceptedAt desc/id asc. OWNER/ADMINISTRATOR, live membership;
foreign/missing ID 404, invalid UUID 400, TECHNICIAN 403. Архивные карточки доступны.

Repairs intake (04-01, проверено HTTP/PostgreSQL): GET/POST /api/v1/repairs,
GET /api/v1/repairs/{id}; exact fields OpenAPI RepairCreate/RepairOrder.
OWNER/ADMINISTRATOR; tenant из live membership. Customer/device активны и совпадают,
assignedMemberId только активный TECHNICIAN текущего tenant. Foreign/mismatch 404,
archive 409 RESOURCE_ARCHIVED. requestId optional: одинаковые key/payload повторяют
201 с прежним заказом, изменённый payload 409 IDEMPOTENCY_CONFLICT; без key новый
заказ. Number UST-UTCYEAR-NNNNNN, tenant uniqueness, 409 NUMBER_EXHAUSTED.
Money preliminaryPriceMinor в тиын, advance запрещён strict schema. List search
number/reportedIssue, page/pageSize<=100, acceptedAt desc + id asc.
CRM history читает persisted RepairOrder (04-04).

Repairs workflow/journal: POST /repairs/{id}/transitions and /works; GET /journal and OWNER-only /audit. Assigned TECHNICIAN may read its repair/journal and append permitted work/status. Optional expectedStatus is a 409 concurrency precondition. Public projection is authenticated and excludes internal status comments. Edges/returns/retries: docs/stages/04.md, ADR-016, OpenAPI.
ADR-055: transition/work/assignment use transaction-bound authentication before
the initial scoped lookup and after Repair lock wait. Post-lock scope pins the
original tenant/actor and rechecks current session, active membership, role and
assignment. Root mutation transactions explicitly use ReadCommitted, including
snapshot connection defaults. Revoked/inactive session →401, removed/unassigned
technician →404, forbidden live-role action →403, stale expectedStatus →409.
Assigned technician's allowed work/status remain available after admin downgrade;
assignment and restricted transitions stay forbidden. A revoke after final admission
does not cancel an admitted transaction. Read/projection contracts are unchanged.


Attachments (04-03): POST/GET /api/v1/repairs/{repairId}/attachments, GET /{id}/download, DELETE /{id}. OWNER/ADMINISTRATOR или assigned TECHNICIAN, tenant/live session checks на каждом пути. POST raw JPEG/PNG/WebP <=8MiB, UUID query requestId обязателен; content checked/re-encoded JPEG <=2048px без metadata. Same bytes+MIME/key повторяет 201/id, changed/revoked key 409. List data.items/pagination; поля id/mime/size/createdAt. Download data.url/expiresIn=60, no-store, временная bearer capability; session revoke запрещает новую подпись, выданная живёт до TTL/удаления bytes. DELETE logical revoke, повтор200 receipt (ADR-034). Foreign/nested mismatch 404; malformed 400, size 413, type/content 415, storage 503. Только private local S3. Точный OpenAPI 0.4.2; failure semantics docs/stages/04.md, ADR-017.

Repair workplace (04-04): GET /repairs/workspace — pagination/search/status/priority/
assignedMemberId(UUID|unassigned)/overdue(true|false). OWNER/ADMINISTRATOR tenant queue,
TECHNICIAN только назначенные ему, фильтр назначения пересекается с этим scope.
Прежний GET /repairs остаётся административным. GET /repairs/{id} дополнен безопасными
customer(name/phone)/device/assignedMember и availableTransitions(status/requiresReason),
рассчитанными серверным workflow для текущей роли. PATCH /repairs/{id}/assignment —
OWNER/ADMINISTRATOR, active same-tenant TECHNICIAN или null; row lock + атомарный
ASSIGNMENT_CHANGED audit; повтор текущего назначения без нового аудита.
GET /repairs/dashboard?days=7|30 — repeatable-read counts по имеющимся статусам
(отсутствующий = 0), active/overdue, до 10 urgent active и latestActions, zero-filled
UTC calendar chart включая сегодня. TECHNICIAN получает только назначенные заказы
и их действия; финансовых показателей нет. OpenAPI 0.4.3.

Dashboard latestActions — безопасная activity projection: id/action/createdAt/repairOrderId/actorId, без details и organizationId. Полный audit endpoint остаётся OWNER-only.

File admission (ADR-059): upload/revoke используют transaction auth и pinned
membership/tenant после scoped Repair lock, явно ReadCommitted; assigned TECHNICIAN
разрешён. Photo download после storage signing/setup повторно проверяет live
session/assignment и non-revoked row до URL release. PDF create проверяет admin
после snapshot capture до receipt/render и после Organization lock в final
ReadCommitted transaction до replay/write. PDF download после S3 GET/SHA-256
проверяет pinned admin до/после audit insert в ReadCommitted: auth denial после
FK wait откатывает audit и не возвращает bytes. Wire fields/codes, snapshot,
компенсация кандидата и durable deletion прежние. Это final admission, не отмена
уже допущенного ответа или ранее выданного60s URL.

Diagnostics (05-01): POST /diagnostics + GET /repairs/{id}/diagnostics, exact schemas OpenAPI 0.5.0. OWNER/ADMINISTRATOR or assigned TECHNICIAN, live tenant membership. Append only in DIAGNOSIS; correction is a new immutable entry. Read history in any status, createdAt desc/id desc, page/pageSize<=100. requestId optional: same actor/order/findings/outcome repeats 201/id even after status advances; mismatch 409 IDEMPOTENCY_CONFLICT, wrong status 409 INVALID_STATUS, foreign/unassigned 404, invalid input 400. Atomic DIAGNOSTIC_ADDED audit references entry; full audit remains OWNER-only. Outcome does not change repair status.

Estimates (05-02): POST /estimates creates immutable DIAGNOSIS-only versions; GET /repairs/{id}/estimates paginates version desc. Same admin/assigned-technician policy as diagnostics. LABOR/PART quantity 1..100000; integer unitPriceMinor 0..1e9; safe integer totalMinor computed server-side. Future expiresAt, risk default empty. requestId retries original actor/payload; changed payload 409; no status transition. See OpenAPI EstimateCreate/Estimate and ADR-020.

Approvals (05-03): POST /approvals admin issue, GET /repairs/{id}/approvals admin/assigned history, POST /approvals/{id}/revoke admin. Public GET /public/approvals/{id} is read-only; POST /public/approvals/{id}/decision requires X-Approval-Token, confirmed=true, version/requestId and APPROVE/REJECT/CLARIFICATION. Latest estimate, AWAITING_APPROVAL, min(24h,estimate expiry), revocation and replay checks. Exact retries return original receipt; changed decisions conflict. No automatic status change. Additional identity verification unconfigured (409 for requiresIdentityVerification); no delivery or legal signature claim. OpenAPI ApprovalCreate/ApprovalDecision/CustomerApproval/ApprovalView and ADR-021.

Diagnosis/estimate/approval admission (ADR-058): private auth uses the same
transaction connection, including history. No second pool connection is required.
Create/issue recheck live session/active role and initial user/member/tenant after
Organization→Repair locks, before requestId replay or write. Revoke rechecks admin
access after Repair lock before returning a receipt, deciding conflict or writing.
Logout/inactive →401, lost admin rights →403; assigned TECHNICIAN remains permitted
for diagnostics/estimates, unassigned →404. All five write paths including public
explicit decision force ReadCommitted: current status409, revoked/decided409 and
exact decision retry200 instead of stale-snapshot SQL500. Existing error codes,
wire schemas, public capability proof and immutable audit/outbox semantics stay.
Read histories/view retain RepeatableRead. Late revoke does not cancel an admitted
transaction; no promise of cancellation after the final access check.

Mobile estimate flow (05-04) consumes existing diagnostic/estimate/approval histories and POST /repairs/{id}/transitions with expectedStatus. Decision receipts retain version/time; expired/revoked/superseded outstanding challenges are labelled separately. Clarification requires an explicit reasoned return to diagnosis before creating a new version. No new endpoints, schema or automatic decision/status side effects.

Queued administrative writes (ADR-053): POST /inventory, /suppliers,
/stock-movements and /repairs acquire Organization lock and recheck live session,
active membership, role and pinned tenant/actor through the transaction before
lookup/replay/write. Explicit ReadCommitted prevents an old connection snapshot.
Committed downgrade →403; deactivation/logout before this check →401, without
stock/catalog/counter/order effects. A later session revoke does not cancel an
already-admitted transaction. Other mutation paths have separate contracts.

Inventory (06-01): GET/POST /inventory, GET /inventory/{id}, GET/POST /suppliers,
GET/POST /stock-movements. Exact schemas OpenAPI 0.6.0. Staff read, admin roles write,
foreign IDs 404. Initial quantity only 0; unique tenant SKU; min stock query <= minimum.
RECEIPT positive, ADJUSTMENT signed nonzero delta, reason required. Idempotency-Key
required, tenant stock scope + actor/payload fingerprint: original 201 or changed
payload 409. Decimal money serializes as integer tiyn strings; stockValueMinor and
valueDeltaMinor are authoritative, proportional negative rounding per ADR-022.
No mutation/deletion of past movements. Reservation contracts follow below; payments are described in the 06-03 contract below.
# Reservations (06-02)

POST /inventory/{id}/reservations {repairOrderId,quantity,reason?}; POST
/reservations/{id}/consume|release {reason}; обязательный Idempotency-Key, 201 data
ReservationOperation с reservationId. Default reserve reason: Repair parts reservation.
GET /repairs/{id}/reservations — bounded items/pagination, текущий status и operations.
OWNER/ADMINISTRATOR или assigned TECHNICIAN; foreign/unassigned 404. Все write
keys scoped tenant+reservation operation; same actor/action/id/body replay original
receipt, changed payload 409 IDEMPOTENCY_CONFLICT. Повтор завершения с новым key
409 RESERVATION_CLOSED. Reserve/consume closed order 409 REPAIR_CLOSED.
Закрытие заказа с RESERVED возвращает 409 ACTIVE_RESERVATIONS, явное release
с причиной разрешает отмену. Quantity = physical; availableQuantity = quantity -
reservedQuantity. Consume cost хранится в ReservationOperation.valueDeltaMinor,
receipt/adjustment cost — в StockMovement. OpenAPI содержит точные схемы.
ADR-054: live session/active membership и pinned tenant/actor перечитываются через
transaction client после Organization lock до reservation lookup и после Repair
lock до scoped order lookup/replay/write. Root transactions явно ReadCommitted.
Снятый во время ожидания TECHNICIAN получает404 без stock/operation/audit effects;
revoked session до последней проверки —401, в том числе для отсутствующего ID.
Назначенный TECHNICIAN сохраняет доступ после downgrade ADMINISTRATOR→TECHNICIAN.
Same-key replay требует текущего доступа. Поздний revoke после final admission
не отменяет уже разрешённую транзакцию. Wire schemas/стоимость/закрытие прежние.

### 06-03 manual payments (ADR-024)

POST /payments {repairOrderId,amountMinor,method,reason?}, POST /refunds
{paymentId,amountMinor,reason}, POST /discounts {repairOrderId,amountMinor,reason}.
Amounts: positive safe integer KZT tiyn; methods CASH/BANK_TRANSFER/KASPI_MANUAL/OTHER.
Idempotency-Key required (tenant+operation); identical normalized payload/actor
returns original 201 receipt, changed payload/actor → IDEMPOTENCY_CONFLICT.
GET /payments|refunds|discounts?repairOrderId=&page=&pageSize= returns bounded history.
GET /repairs/{id}/finances returns integer string price/discount/total/paid/refunded/
netPaid/debt/credit *Minor. OWNER/ADMINISTRATOR only, foreign order/payment → 404.
Price = latest estimate, else intake price or zero; debt/credit split the signed
balance. Provisional price is distinct from revenue/profit. Refunds link original
payment and inherit its method; over-refund → REFUND_EXCEEDS_PAYMENT, discount over
price → DISCOUNT_EXCEEDS_TOTAL. New estimate below discounts → ESTIMATE_BELOW_DISCOUNT.
Append-only, atomic audit and common Organization → Repair lock; no external charge.
ADR-052: recheck the live session, active membership and role inside the transaction
after Organization and again after Repair lock waits, before private refund lookup,
receipt replay or new writes. Committed downgrade →403; deactivation/session revoke
→401. A revocation after the final authorization check does not cancel an already
authorized in-flight transaction. This guarantee covers these three financial POSTs.
Root writes explicitly use ReadCommitted even with a different connection default.
Internal composition requires a ReadCommitted transaction; snapshot isolation is
rejected before locks/writes because a second read would retain a stale grant.
Exact schemas/responses: docs/openapi.json. Mobile repairs/payments.jsx retains
body/key across uncertain failures; explicit retry cannot create a second receipt.

### Reports (06-04, ADR-025)

GET /reports/financial accepts no query parameters. OWNER/ADMINISTRATOR only,
active membership tenant. Lifetime KZT tiyn strings: revenueMinor, costMinor,
grossProfitMinor, workInProgressCostMinor, receiptsMinor, refundsMinor,
netCashMinor, debtMinor, creditMinor. Revenue uses delivered orders less discounts;
cash/refunds are independent. Saved consumed-parts cost, no payroll/overhead.
Cancelled orders have no receivable; retained cash is refundable credit.

Financial aggregation runs in PostgreSQL numeric under the same RepeatableRead
transaction and returns one row. API keys/types and recognition rules are unchanged
(ADR-042); no floating-point money or full journal payload reaches Node.js.

GET /reports/stock-reconciliation?page=1&pageSize=20 (max 100) compares each
physical/value/reserved balance with movement/consumption/reserve journals.
Signed deltas and reconciled boolean; read-only, scoped pagination. Both return
the data envelope, Cache-Control: no-store, strict shared query validation (400),
live finance RBAC (403), RepeatableRead snapshots. Exact schemas in OpenAPI.
Reconciliation SQL numeric aggregates are restricted to the selected page’s
tenant item IDs. Page scalars, ledgers and count share one RepeatableRead snapshot;
response keys/types, name/id sorting and signed differences are unchanged. Empty
and out-of-range pages return [] with the correct tenant total. No automatic
correction or full journal materialization in Node.js (ADR-043).

Mobile admin dashboard: repairs/reports.jsx, ru/kk/en, exact tiyn display,
retry and loading/error/empty/offline states.

07-04/CX-05: ApprovalIssued returns absolute `url=PORTAL_ORIGIN/approval/{id}#token`;
origin is validated deployment config, never Host/forwarded headers. Exact issue retries
reconstruct the same capability/TTL; the portal consumes only fragment → X-Approval-Token. Public approvals: PostgreSQL 120 requests/IP/minute
including invalid requests, no-store/no-referrer. Identical network retries retain
requestId. GET /documents/{id}: live admin tenant metadata lookup of opaque staff
QR locator; foreign/absent 404, technician 403, unauthenticated 401.
GET /public/tracking/{token}/portal/details: live tracking capability/limiter;
{expectedAt, workshop:{name,contact}, history:[{toStatus,createdAt}]}, latest 100
status events without comment/reason/actor. OWNER settings accepts optional nullable
publicContact (max 500), explicit public text, default null. OpenAPI 0.7.3; ADR-029.

Notifications: GET /notifications?page=1&pageSize=20 (max 100), GET
/notifications/{id}; active membership own inbox only, including OWNER. Tenant and
recipient derive from auth; foreign ID 404, malformed/extra query 400, anonymous
401, no-store. data.items/pagination or data event with local receipt and bounded
attempt history; no credentials, dedupKey or lease token. DELIVERED means local DB
inbox only. Producer retry/domain rollback and crash semantics: ADR-030,
docs/notifications.md; exact wire schema in OpenAPI. Event includes localized
messages.ru/kk/en and channels (EMAIL/EXPO state/attempts/bounded history), without
recipient email or lease fields. Channel DELIVERED means local Mailpit acceptance;
Expo always UNCONFIGURED. POST /notifications/{id}/whatsapp accepts strict
{phone: E.164, locale?: ru|kk|en}, returns {url, state: LINK_ONLY}, same own-recipient
ACL and no-store, no external action/delivery write. Organization settings add
optional notificationEmail/notificationPush booleans (default false), OWNER mutation
through existing endpoint; locale/timeZone remain required. ADR-031.

Socket.IO: `/socket.io`, handshake auth.accessToken; server-only sync:ready / sync:invalidate, recipient scope, bounded hints and mandatory reconnect REST resync. See docs/synchronization.md and OpenAPI x-socket-io.
ADR-045 changes only server polling: sequential batches, live grants before/after
reads, the same 100-record limit per recipient/visibility and independent socket
sequence. No REST endpoint, request/response or Socket.IO wire schema changed.

Mobile synchronization: apps/mobile/src/synchronization uses authenticated Socket.IO credentials from the existing single-flight session refresh; reconnect/foreground invalidates tenant queries and refetches active REST observers. Sequence dedup is connection-scoped; drafts stay in mounted forms, mutations have no offline queue. Scheduled reminders use the existing notification worker/outbox (ADR-033).

Repair workspace performance: прежние page/pageSize, OR substring search и tenant/assigned
policy сохранены; deterministic acceptedAt DESC/id ASC поддержан индексом.
Mobile list cache 15s, mutation/reconnect invalidation; docs/stages/09.md.

Private journal statusHistory/works, diagnostic history items и dashboard latestActions
имеют optional nullable actorName (current tenant member display name). actorId
сохранён; create/transition responses могут не содержать actorName. Public journal
и tracking/details не включают member names/IDs. Presentation не меняет контракты
integer tiyn и ISO/UTC; локализация выполняется клиентами (ADR-041).


CX-04 contract addition (verification ongoing): initial POST /repairs data.tracking
contains one-time token/absolute configured PORTAL_ORIGIN URL; retries/list/detail
omit it. Existing tracking issue URL is now absolute. New POST /repairs/{id}/tracking-links/rotate
strict empty body, live admin/tenant + Repair lock, atomic replacement/TRACKING_ROTATED.
Owner settings add trackingExpiresInDays1..30 (migration026). Full details:
customer-links.md, ADR-066, openapi.json. Approval absolute URLs/share are described in approval-links.md (CX-05).


CX-07 (локально IN_PROGRESS): GET /search?q=&limit=1..10 — scoped bounded
repairs/customers/devices, active-first, literal wildcard escaping. TECHNICIAN
assigned-only repairs с SQL phone mask, CRM arrays empty; tenant из live tx auth.
Staff GET /documents/{id} дополнен repairOrderId только после прежнего admin/tenant
ACL. Схемы OpenAPI и подробности global-search.md; full814/814/native20+4 PASS, публикация pending.

CX-11 / ADR-069: Organization settings GET resolves strict policy defaults (PD-010);
OWNER PATCH merges only supplied policy keys under the existing Organization lock.
Repair GET exposes scoped `approvalRequirement {required,satisfied,source}`
(CUSTOMER_LINK / STAFF_VERBAL / null) and optional availableTransitions.blockedBy.
Transition independently enforces current policy/estimate/balance/role after
Organization→Repair locks; debt ownerOnly requires OWNER and a nonempty reason.
POST /approvals/manual is OWNER/ADMINISTRATOR only, requires order/estimate/version,
requestId and comment; GET /repairs/{id}/manual-approvals also permits assigned TECHNICIAN.
Separate attestation preserves public decisions. After REJECT/CLARIFICATION a NEW
record must acknowledge the current customerDecisionId (PD-011); stale causal ID
returns409 CUSTOMER_DECISION_CONFLICT. Same actor/key/payload replays the original
receipt without renewing its authority. A new estimate needs a new agreement.
These private fields are excluded from public portal responses; OpenAPI owns schemas.
