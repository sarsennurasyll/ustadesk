# UstaDesk — целевая ERD

Это модель для последующих additive migrations, а не существующая Prisma schema.
Tenant-owned сущности имеют organizationId, timestamps и составной ключ
(organizationId, id); дочерние FK включают organizationId. User — глобальная identity.

```mermaid
erDiagram
  User ||--o{ OrganizationMember : joins
  Organization ||--o{ OrganizationMember : has
  User ||--o{ Session : authenticates
  User ||--o{ PasswordResetToken : recovers
  Organization ||--o{ Invitation : invites
  Organization ||--|| OrganizationSettings : configures
  Organization ||--o{ Customer : owns
  Customer ||--o{ Device : owns
  Customer ||--o{ RepairOrder : requests
  Device ||--o{ RepairOrder : repairs
  OrganizationMember ||--o{ RepairOrder : assigned
  RepairOrder ||--o{ RepairStatusHistory : transitions
  RepairOrder ||--o{ Diagnostic : diagnoses
  RepairOrder ||--o{ Estimate : versions
  Estimate ||--|{ EstimateItem : contains
  Estimate ||--o{ CustomerApproval : decisions
  Estimate ||--o{ ManualApproval : staff_attestations
  RepairOrder ||--o{ ManualApproval : verbal_history
  OrganizationMember ||--o{ ManualApproval : records
  CustomerApproval o|--o{ ManualApproval : acknowledged_decision
  RepairOrder ||--o{ RepairWork : performs
  Organization ||--o{ InventoryItem : stocks
  Organization ||--o{ Supplier : owns
  Supplier ||--o{ InventoryItem : supplies
  InventoryItem ||--o{ StockMovement : ledger
  InventoryItem ||--o{ StockReservation : reserves
  RepairOrder ||--o{ StockReservation : requires
  RepairOrder ||--o{ Payment : receives
  Payment ||--o{ Refund : reverses
  RepairOrder ||--o{ Attachment : photos
  RepairOrder ||--o{ Document : documents
  RepairOrder ||--o{ PublicTrackingToken : exposes
  Organization ||--o{ Notification : outbox
  Organization ||--o{ AuditLog : audits
```

Organization scope также обязателен для Supplier и всех бизнес-потомков на диаграмме.
OrganizationMember: unique(organizationId, userId); назначение мастера проверяет
активное membership того же tenant. Device.customerId и RepairOrder.customerId/deviceId
не могут связывать разных клиентов/организации. Номер заказа unique(organizationId, number).
Estimate version unique(repairOrderId, version); approval привязан к конкретной версии.
StockReservation связывает item и order одного tenant. Payment/refund, stock movements,
status history и audit сохраняются; каскадное удаление истории запрещено.
Session/reset/invitation/public tokens хранят digest, expiry и revoke/used state.
Индексы: tenant + фильтры/порядок списков; ledger tenant + resource + createdAt;
idempotency unique(organizationId, operation, key) с fingerprint и сохранённым результатом.

Фактически реализованы Organization, User, OrganizationMember и Session. Session
ссылается на membership (а через него на user/organization); email уникален и
нормализуется приложением. Membership unique(organizationId,userId), active и role.
Также реализованы RefreshUse (sessionId FK, прежний hash PK), PasswordReset
(userId FK, unique tokenHash, expiresAt/consumedAt) и AuthRateLimit (digest key PK,
count/expiresAt). FK RESTRICT сохраняют replay/identity relations. Остальные
сущности диаграммы планируются.

Реализованные дополнения identity: OrganizationSettings (organizationId PK/FK,
locale/timeZone), Invitation (organizationId, createdById, email, MemberRole,
tokenHash unique, expiry/consumed/revoked). Creator FK → OrganizationMember
(id, organizationId) не допускает cross-tenant creator. Invitation role CHECK
исключает OWNER; FK RESTRICT сохраняют историю. Migration 202610230003_organization_roles.

Customer реализован: organizationId FK RESTRICT, composite unique(id, organizationId) для будущих tenant relations, phone non-unique +digits CHECK. Индексы tenant/phone, tenant/archive/name/id, tenant/createdAt/id, tenant/updatedAt/id. Nullable archivedAt/email/notes. Additive migration 202610230004_customers.

Device реализован: обязательные customerId/type/manufacturer/model, nullable serialNumber/archivedAt; composite FK (customerId, organizationId) → Customer, FK RESTRICT/NO ACTION. Unique(id, organizationId), tenant/customer, tenant/archive/model/id и timestamp indexes. Migration 202610230005_devices.

04-01 schema addition (migrate deploy и PostgreSQL tests подтверждены):
RepairCounter PK(organizationId,year), atomic value. RepairOrder composite
deviceId/customerId/organizationId FK, customer tenant FK, nullable assignment tenant
FK; unique organizationId/number and organizationId/requestId. Preliminary price
Decimal(16,0), no advances. acceptedAt/id tenant index. ADR-015.

RepairStatusHistory/RepairWork/AuditLog implemented: composite repairOrderId/organizationId and actorId/organizationId FK, restrictive deletion; tenant/order/time/id indexes. Initial history only for new intake; append-only API. ADR-016.

Estimate → RepairOrder/OrganizationMember via composite tenant FK; unique repair/version and tenant/requestId. EstimateItem → Estimate via composite tenant FK; ordered immutable LABOR/PART rows with integer quantity and exact Decimal prices/totals. Migration 202610230010_estimates.

06-01 implemented: Supplier → InventoryItem uses composite tenant FK; StockMovement
→ InventoryItem/OrganizationMember composite tenant FK, unique tenant requestKey.
InventoryItem stores nonnegative quantity/stockValueMinor with DB CHECK bounds.
StockReservation → InventoryItem/RepairOrder and ReservationOperation → reservation/actor
use composite tenant FK (migration 202610230013_reservations). InventoryItem reservedQuantity
is constrained to [0,quantity]; operations retain exact consumed valueDeltaMinor.
Payment/Refund/RepairDiscount implemented in 202610230014_payments: composite
order/actor/tenant FK; Refund also references original payment/order/tenant.
Unique tenant/requestKey per operation, order/time/id indexes, Decimal(16,0),
positive amounts, nonempty reason, payment method CHECK. DB append-only triggers
require procedural SQL review with a full-file checksum review. Reports are implemented (ADR-025).

08-01: OrganizationMember (id,organizationId) → NotificationEvent
(recipientId,organizationId); optional RepairOrder (id,organizationId) reference.
NotificationEvent → Notification (unique eventId) and NotificationAttempt
(unique eventId,number). Recipient/tenant/dedupKey uniquely identifies a producer
receipt; event ownership governs all history reads. Migration 202610230019.

Implemented audit addition: Attachment ||--o| AttachmentDeletion, composite
(attachmentId,organizationId) FK and unique intent. Job holds technical state,
attempts/lease/error code, no credentials/raw errors. Migration 202610240024;
lifecycle/alternatives: ADR-034.


Immediate NotificationEvent/NotificationDelivery.availableAt defaults are explicitly
DB-generated CURRENT_TIMESTAMP (additive migration202610260025, ADR-064), matching
PostgreSQL claim time. Existing explicit future/retry values are preserved.

CX-04/additive migration202610270026: OrganizationSettings.trackingExpiresInDays
NOT NULL DEFAULT30, CHECK1..30. Существующая PublicTrackingToken сохраняет только
hash/expiry/scope; intake создаёт capability атомарно с заказом. Новых таблиц нет.


CX-07 локально/additive migration027: GIN pg_trgm indexes на Customer.name/phone
и Device.serialNumber/model/manufacturer. Данные/relations не изменены; прежние
SQL сохранены. Реальные test_run migrations/10000-order EXPLAIN и full814/814 gate прошли.

CX-11/additive028–029: OrganizationSettings.policies JSONB NOT NULL default{};
resolved/strict defaults PD-010. ManualApproval stores actor, exact estimate version,
mandatory comment, VERBAL method, DB-createdAt and organization/requestId uniqueness.
Composite FKs bind order/tenant/actor/estimate-version. Optional customerDecisionId
references CustomerApproval(id,repairOrderId,organizationId,version), never another
order or tenant; enables NEW verbal agreement under PD-011 without changing client
decisions. ManualApproval has no update/delete route; CustomerApproval retains its existing explicit decide/revoke lifecycle.
