# UstaDesk — архитектура

Foundation wire schemas принадлежат shared; общий Axios client доступен через
`@ustadesk/shared/client`, mobile wrapper владеет ENV/default instance (ADR-009).
API сериализует health через общую Zod schema; политика доступа остаётся в API.

Статус: npm workspaces, shared validation, Express/PostgreSQL foundation и мобильный
Expo Router каркас реализованы; customer-web — React/Vite tracking portal. Наличие
документа не доказывает прохождение acceptance checks. Актуальное развитие —
docs/product/TASK_STATUS.md; deterministic gates — scripts/quality/check.py.
Исходный план36 задач сохранён в docs/archive/legacy-development/.

- apps/mobile: React Native0.88 + Expo/Router58 + React19.3.0, JavaScript/JSX; Query для server state,
  Zustand для локального UI/identity, Axios для API, light/dark и ru/kk/en.
  RHF/shared Zod формы, SecureStore и protected routes реализованы. Контроллер
  src/auth/session.js владеет refresh single-flight; runtime.js — native vault/Query.
  Токены вне observable store; tenant switch/logout отменяют queries и очищают cache.
  UI navigation is local view state: compact orders filters, retained repair
  sections and separate More/settings. Hidden visited panels keep draft/retry
  state; back guards unconfirmed payment/stock requests (ADR-039). Auth consumes
  Expo Router safe-area context; root owns StatusBar. См. navigation.md.
  Preferences hydrate before the first UI from a separate versioned SecureStore
  record (locale/theme allowlist only). Portable controller owns validation,
  serialized writes and failure/retry; native adapter owns the vault key (ADR-040).
- apps/customer-web: React19.3.0/DOM19.3.0/Vite, только клиентские capability-ссылки и разрешённые поля.
  Root tests declare the same renderer pair directly; native React resolves once
  across workspaces. No global decoder override or CommonJS/ESM shim (ADR-050).
- services/api: Node LTS + Express; module routes/controllers/services/policies/schemas.
  Domain service владеет бизнес-инвариантом и транзакцией, policy — проверкой доступа.
- services/api/prisma: PostgreSQL schema и новая additive migration для каждого изменения.
- packages/shared: публичные Zod contracts/enums и ru/kk/en, без server secrets/Prisma client в UI.
- infrastructure: локальная конфигурация; сервисы разработки — отдельные localhost dev/test
  PostgreSQL, S3/MinIO и Mailpit с сохраняемыми volumes.

Поток записи: mobile/portal → API validation → подтверждённый tenant/role → owning
service → PostgreSQL transaction (state + ledger/audit/outbox) → ответ и локальный
worker/event. Клиентский cache и Socket.IO не являются источником истины.

Транзакционные границы склада/денег/статусов описаны в исходном плане; суммы — KZT
minor units или точный Decimal. Tracking не равен разрешению согласовать смету.
Реализованный modules/public выдаёт scoped random tracking capability с hash-at-rest,
expiry/revoke и PostgreSQL IP limiter; публичный select не читает CRM PII/финансы.
Административные мутации проверяют live membership tenant и пишут audit атомарно.
ADR-026/028; portal UI читает отдельный /portal endpoint с latest estimate и opt-in
Attachment/Document. Public service владеет live capability file proxy и admin
publication/audit. Storage URLs не выдаются; default private, ADR-027 documents.
ADR-060: admin issue/revoke/visibility serialize on scoped Repair with pinned
transaction auth/ReadCommitted after the wait. Portal data rechecks capability
after assembly; file release uses one fresh capability+visibility query after S3
and before integrity reporting/bytes. Expiry is also checked after DB awaits.
No transaction spans storage, no change to public projection, consent or limiter.
CX-04/ADR-066: shared public/links helper создаёт tracking capability внутри
intake Organization transaction и явной Repair-locked rotation; configured
PORTAL_ORIGIN формирует абсолютную ссылку. TTL — OrganizationSettings1..30дней.
Raw URL только в одноразовом ответе и локальном state mobile card, без persistence
или query/mutation cache. Согласование остаётся отдельной capability; CX-05 использует тот же trusted PORTAL_ORIGIN
для absolute approval fragment URL. Mobile переиспользует ShareLink; просмотр
не является согласием, identity verification остаётся unconfigured (ADR-068).

Карта владельцев: [MODULE_MAP.md](MODULE_MAP.md). Принятые решения:
[DECISIONS.md](DECISIONS.md). Стабильные API: [api-contract.md](api-contract.md).
Обновлять только изменившиеся границы после реализации; планируемое отличать от фактического.

Основание 01-01: Node 24 LTS (`.nvmrc`, engines), ESM JavaScript, ESLint flat config,
Vitest для unit/integration/tasks/acceptance. Shared экспортирует Zod-схемы UUID,
ролей, локали, pagination и неотрицательных безопасных целых minor units KZT.
Это валидация формы данных, не реализация RBAC. Зависимости направлены от
apps/services к shared; shared не импортирует приложения, Prisma или secrets.
Модульные routes → controller → policy/service → Prisma остаются целевой структурой.
Сервис владеет транзакцией и audit/outbox; worker отправляет события после commit.
Модульные владельцы: identity — membership/session; CRM — customer/device;
repairs — lifecycle/assignment; estimates — version/approval; inventory — stock ledger;
payments — money ledger; public/documents — capabilities/allowlist;
notifications — outbox/delivery. Подробности ограничений: [invariants.md](invariants.md),
планируемые связи: [erd.md](erd.md). Общий foundation API-клиент реализован (ADR-009);
бизнес-endpoints добавляются позже.

Реализован API foundation: services/api/src/server.js (Express 5), app.js (health/errors),
config.js (Zod), logger.js (Pino). app.js ставит REST security/no-store headers
до parsers/routes; CORS grants отсутствуют (portal same-origin proxy).
Redaction credential fields и границы проверки: docs/SECURITY.md. Prisma 6: Organization, additive migration.
Prisma CLI/config 6.19.3 использует scoped deepmerge-ts 8.0.2 для config merging
(ADR-038); CLI/client major и прикладные schema/queries этим не меняются.
Health исполняет SELECT 1; SIGTERM/SIGINT закрывают HTTP и Prisma.

Identity API реализован в modules/auth: routes валидируют shared schemas, service
владеет atomic registration/session и проверяет JWT → DB session → active membership.
Organization policy/settings/invitations принадлежат modules/organizations/{routes,service}.js,
список/изменение сотрудников — modules/members/service.js; auth проверяет persisted session/membership. Prisma содержит Organization,
User, OrganizationMember, Session, RefreshUse, PasswordReset и AuthRateLimit.
Auth service владеет rotation/reuse, session revoke/list и password recovery;
startup требует JWT_ACCESS_SECRET >=32. Recovery lookup/SMTP выполняются после
одинакового HTTP accepted в bounded volatile queue с graceful drain и безопасными
operational codes (ADR-035); crash не гарантирует доставку.
mail.js допускает только local Mailpit, rate-limit.js использует PostgreSQL.
Invitation и OrganizationSettings реализованы; composite creator FK ограничивает tenant.
Organization lock сериализует owner mutations/accept; User lock — session switch.
Owner mutation and existing-account accept reauthenticate through the transaction
after the lock, pin source user/member/tenant and use explicit ReadCommitted
(ADR-056). Accept's original source scope may differ from destination; session
proof must be current before token consumption. Anonymous new accounts keep the
existing token/name/password flow; invitation-created membership is still atomic.
См. ADR-010/011/012, docs/auth.md и docs/stages/02.md.

CRM customers: modules/customers routes/shared Zod → service → Prisma Customer. Scope из auth membership, OWNER/ADMINISTRATOR. Tenant writes сериализуются row lock Organization для duplicate warnings; после lock повторно проверяют session/active role и pinned user/member/tenant через transaction-bound auth, root writes явно ReadCommitted (ADR-057). Списки читаются в RepeatableRead. Devices: modules/devices routes/shared Zod → service → Prisma Device; composite customerId/organizationId FK. Общий Organization lock сериализует связь с архивированием Customer и repair intake. Смена клиента при существующем RepairOrder отклоняется409 DEVICE_HAS_REPAIRS до UPDATE; связи истории не переписываются. Mobile CRM: src/crm/{model.js,screen.jsx}, RHF/shared Zod, tenant Query keys. History routes используют те же scoped services и последние100 реальных RepairOrder, включая архивные карточки.

Repairs intake реализован (04-01; HTTP/PostgreSQL verification passed):
modules/repairs owns atomic allocation and intake, shared owns schemas,
mobile src/repairs owns list/form/detail/workplace/dashboard. Composite device/customer/tenant and member FK,
Organization lock + RepairCounter; ADR-015. Intake reauthorizes the pinned actor/tenant through its ReadCommitted transaction after the lock, before replay/allocation (ADR-053). No financial effects. workflow.js owns explicit transitions/returns; order row lock serializes status/work and atomic audit. StatusHistory/RepairWork/AuditLog use composite order/actor tenant FK; assigned technician access, OWNER-only audit (ADR-016).


Attachments: modules/attachments owns private local S3 adapter, sharp image validation/re-encode and metadata/audit transactions. Shared owns UUID/pagination input schemas. Attachment composite order/actor/tenant FK; repair row lock handles upload replay. Logical revoke/audit/AttachmentDeletion commit atomically; deletion-worker removes bytes after commit, fenced lease/max 5 attempts (ADR-034, additive migration 202610240024). Upload compensation remains outside SQL. Short ACL-gated presigned GET; already issued URLs retain their original <=60s TTL until physical deletion; assigned technician policy. Mobile src/repairs/attachments.jsx owns picker/camera/upload panel. ADR-017 and docs/stages/04.md describe capability TTL and failure windows.

Repair workplace (04-04) stays inside modules/repairs: assignment uses existing repair
row lock and audit. Workspace intersects technician membership scope with filters.
Transition/work/assignment auth runs on the held transaction connection before
lookup and after the repair lock, with pinned actor/tenant and fresh role/order.
Root ReadCommitted avoids stale snapshots and second-connection waits (ADR-055).
Dashboard uses a repeatable-read snapshot and PostgreSQL UTC day aggregation.
CRM owning services project latest 100 persisted repairs after their existing ACL.
Mobile home uses dashboard.jsx; workplace.jsx composes shared RHF schemas, server
permitted transitions, chronological journal and existing private photo panel.

Diagnostics owner: modules/diagnostics (ADR-018), composite order/actor tenant FK. Organization and repair locks serialize requestId and status-sensitive append; Diagnostic + AuditLog atomic. Internal history only; mobile repair detail embeds diagnostics.jsx. Estimates: modules/estimates owns immutable Estimate/EstimateItem versions, same scoped policy and lock order, atomic ESTIMATE_CREATED audit. BigInt totals → Decimal(16,0), safe integer response; mobile estimates.jsx editor/history. Approvals: modules/approvals owns CustomerApproval, separate header capability, admin issue/revoke and explicit customer decisions; repair lock + atomic audit, composite estimate/order/tenant/version FK, ADR-021.

ADR-058: diagnostics/estimates/approval private access authenticates through the
supplied transaction, including history; post-lock checks pin initial user/member/
tenant. Revoke also rechecks live admin scope after Repair lock, before receipt or
effect. All five writes, including explicit capability decision, use ReadCommitted
so current status/assignment/decision determines denial/replay; read-only histories
and public view retain RepeatableRead. Lock order, role policy, public proof and
atomic audit/outbox stay unchanged; no extra pool connection is needed.

Mobile estimate workflow remains in src/repairs: estimate-workflow.jsx reads scoped histories with tenant Query keys, refreshes every 30 seconds and after mutations, and uses existing expectedStatus transitions. estimate-flow.js contains presentation and retry-key handling used by diagnostics/estimates; domain decisions and authorization remain in existing API modules.

Inventory catalog/suppliers are implemented in modules/inventory; stock-movements
owns append-only receipt/adjustment and exact carrying value. Both stock balance
and idempotent ledger receipt commit under Organization row lock (ADR-022). Catalog/supplier creation uses that lock too; live pinned admin/session checks run through the ReadCommitted transaction after it, before lookup/replay/write (ADR-053).
Mobile src/inventory/screen.jsx consumes shared schemas and tenant Query keys.
Reservation operations belong to modules/inventory/reservations.js; shared tenant
stock lock followed by repair lock, atomic balance/reservation/operation/audit.
Auth uses that transaction's connection after both waits, with pinned tenant/actor
and fresh assigned-order scope; root writes force ReadCommitted (ADR-054).
This avoids borrowing another pool connection and snapshot serialization errors
on a concurrent unassignment; currently assigned TECHNICIAN remains authorized.
Closing repairs requires explicit release/consume of outstanding reservations.
Mobile src/repairs/parts.jsx owns selection and retry. Payments are implemented in modules/payments (ADR-024); modules/reports owns lifetime financial and read-only stock reconciliation snapshots (ADR-025), consumed by mobile repairs/reports.jsx on the admin dashboard. Financial totals use
one tenant-scoped PostgreSQL numeric aggregate (financial-query.js), with each
journal grouped before joining; only nine integer-tiyn strings reach Node.
Existing RepeatableRead and per-order debt/credit semantics remain (ADR-042).
Stock reconciliation selects bounded page scalars and aggregates only those tenant
item IDs in SQL numeric; page, journal totals and count share RepeatableRead.
It returns signed drift without repairs, never nested journal history (ADR-043).

Manual payments: Payment/Refund/RepairDiscount composite tenant relations, admin-only
ledger and atomic audit under Organization → Repair locks. Exact order balance uses
latest estimate/intake price, discounts and net receipts; distinct from revenue.
Live session/membership/role checks run through the transaction client after each
lock wait, before refund lookup/replay/write (ADR-052). A later session revoke
does not cancel a transaction admitted at the final authorization check.
Root writes explicitly select ReadCommitted; composition rejects snapshot isolation
before any financial effect so a transaction cannot reuse a pre-wait grant.
Mobile repairs/payments.jsx owns manual forms, history and preserved retry keys.

Documents belong to modules/documents (ADR-027): RepeatableRead source capture,
PDFKit/Noto Sans rendering, private loopback S3, then atomic Document/audit insert.
Saved snapshots and PDF bytes are immutable through the API; downloads validate
live admin membership, tenant and SHA-256. No public storage capability is issued.
ADR-059: attachment writes use transaction auth/pinned member-tenant after scoped
Repair locks in ReadCommitted; photo URL release rechecks ACL after signing/setup.
PDF capture stays RepeatableRead with fresh auth before receipt/render. Final
persistence rechecks admin after Organization lock in ReadCommitted. Download
reads/checks S3 outside SQL, then checks admin before/after audit insert in a short
ReadCommitted transaction; delayed denial rolls audit back and releases no bytes.
No SQL spans storage/rendering; existing TTL/compensation windows stay.

Portal approval reuses modules/approvals via separate fragment capability route,
never the tracking capability. Stable per-payload requestId and explicit consent
checkbox; server transaction still owns version/expiry/replay/audit. Public approval
limiter uses persisted IP hashes. Staff Camera accepts opaque document locator,
resolves live admin tenant metadata; no authorization from QR contents. Public
tracking details expose deadline/status events and only explicit publicContact,
never staff/customer contacts or journal comments. ADR-029.

Notifications implemented in modules/notifications: producer uses caller domain
transaction; independent local worker claims recipient events, atomically commits
inbox receipt/history, and exposes own-member tenant REST history. ADR-030 covers
lease/retry/dedup boundaries; external transports are not implemented in 08-01.
The worker yields between active inbox/channel turns and waits 250ms only on
idle/error cycles. Stop checkpoints finish in-flight work without a new claim;
lease/backoff and domain transactions are unchanged (docs/notifications.md).
Scheduled LOW_STOCK uses scheduled-stock.js INSERT SELECT under the existing
Organization lock instead of Node fanout; same recipient/daily dedup/default
outbox fields, no schema change (ADR-046). scheduled-deadlines.js reads keyset
pages of100 id/expectedAt, keeps JS ISO keys and bulk joins current tenant repair/
active recipients. Rechecks status/deadline to skip stale selections; all pages
remain in the same tenant transaction/lock (ADR-047).
Organization traversal uses ordered id-only pages100; failed tenants roll back
independently while later tenants still run. The first error is rethrown after
traversal, and worker shutdown checks before the next tenant (ADR-048). The worker
drains inbox/channel work between settled tenant transactions, throttling idle/
error attempts250ms (ADR-049). No overlapping loops or delivery under tenant
locks; one slow tenant/SMTP can still delay the next drain, without a latency SLA.

08-02 adds NotificationDelivery intents atomically with inbox receipt. Channel
worker sends through loopback Mailpit outside transactions, then fenced completion;
bounded retries/lease recovery preserve history separately from inbox state.
Expo always UNCONFIGURED, WhatsApp link-only, owner-controlled organization flags
default off; own-member mobile history displays channel outcomes. ADR-031.

Socket transport: modules/synchronization/socket.js owns one sequential poll loop per server, with live auth batches of at most 128 distinct credentials before/after data reads. queries.js reads per-recipient/per-visibility bounded snapshots through parameterized LATERAL, sharing equivalent scopes; per-connection sequence/dedup remain separate. No cached grants, idle SQL without connections or client subscriptions. Server owns rooms; hints contain no repair/customer data. ADR-045; recovery contract: docs/synchronization.md.

Mobile synchronization: apps/mobile/src/synchronization uses authenticated Socket.IO credentials from the existing single-flight session refresh; reconnect/foreground invalidates tenant queries and refetches active REST observers. Sequence dedup is connection-scoped; drafts stay in mounted forms, mutations have no offline queue. Scheduled reminders use the existing notification worker/outbox (ADR-033).

Repair workspace indexes: migration 202610240023_workspace_performance adds mixed-order
B-tree and GIN public.pg_trgm for existing substring search. No service boundary or
transaction semantics changed; measured workload/rollout limits: docs/stages/09.md.

Shared presentation subpath owns exact BigInt-based KZT display/input and localized
workshop instants/document names. Native MoneyInput adapts drafts to existing integer
RHF/API values. Authenticated history services batch tenant-scoped current author
names within existing read transactions; public projections stay explicit. ADR-041.


S3/SMTP configuration (CX-01, ADR-063): integration-config.js validates shared ENV;
startServer binds one configured storage and mail adapters to routes/workers.
Storage I/O and public-origin presigning are separate clients; privacy/HTTPS gates
and live DB ACL both apply. Remote SMTP requires explicit auth/from/TLS; notification
email also requires its external-delivery switch. Local defaults stay loopback.
See integrations.md; external infrastructure/device verification remains separate.


Container boundary preparation (CX-02/ADR-065): separate migration target and
non-root API runtime, static portal, TLS gateway and isolated DB/volumes are in
infrastructure/production/. Local smoke uses internal CA without changing host
trust; real deployment and external backups/alerts remain unauthorized. Authenticated
CMS backup/drill uses existing pg_dump/restore invariants, no destructive restore.


Global search (CX-07, local gates passed; publication pending): modules/search owns bounded
parameterized SQL UNION candidates across tenant-scoped Customer/Device/RepairOrder.
RepeatableRead transaction authenticates live identity; technician only assigned
repairs with SQL-masked phone, CRM remains admin-only. Shared owns query detection/
validation and unchanged phone normalization; mobile SearchField/GlobalSearch reuse
Query, Orders detail, CRM history and protected staff QR locator. ADR-067;
docs/global-search.md. Index migration027 is additive, no data/relations changed.

CX-11 / ADR-069: organizations/policies owns strict policy resolution; repairs/policies
composes current estimate/decision with the existing exact payments balance.
Transition serializes Organization→Repair and reauthenticates after both waits.
ManualApproval is separate from CustomerApproval, tied to tenant/estimate version
and optionally the acknowledged customer decision by composite FKs (additive028–029).
New verbal follow-up under PD-011 never rewrites a client's decision. Mobile uses
scoped preview for disabled controls/reason validation; server remains authoritative.
