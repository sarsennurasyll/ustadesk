# UstaDesk — краткий контекст продолжения

Текущий процесс: встроенный Goal Mode; docs/product/ROADMAP.md и TASK_STATUS.md
владеют новым CX backlog, PRODUCT_DECISIONS.md — подтверждёнными решениями.
Master Report импортирован полностью, но его A.0 runner/commit ограничения
заменены актуальным заданием владельца. Фаза0 migration: старый Codex loop/queue/publisher удалён;
SQL/report/security/HTTP probes — scripts/quality, services — scripts/dev,
Compose — infrastructure/compose.yaml. Post-migration gates и обычная публикация подтверждены: a27d33d6 (Phase0 VERIFIED).
CX-01 VERIFIED (dd9f9bfb, exact remote SHA): configured S3/SMTP и explicit server adapter wiring реализованы;
full gates764/764 app +84 Python/builds/probe и ordinary push прошли.
CX-02 BLOCKED external; local preparation опубликована (83d35d01): infrastructure/production,
separate API/portal Dockerfile, CMS backup/drill (ADR-065); local smoke/full gates
прошли769 app/84 Python +28 TLS/container (включая staged recheck) и10 backup/restore
cases, exact remote SHA подтверждён. VPS/external copies/schedules/alerts BLOCKED до разрешения.
CX-04 VERIFIED (`62689133`, exact remote SHA/GitHub identity): gap относительных tracking URL, отсутствующих intake token/rotate/
mobile share подтверждён и реализован (ADR-066/customer-links.md): backend18/18,
sharing/components9/9, native config2/2. Additive migration026, raw URL только в
card state. Native sharing9/9 с Clip/chooser/intake/TECHNICIAN PASS; +4 Python
foreground parser cases. Full790/790 app +88 Python/builds/probe и36 TLS/container
checks PASS; staged snapshot37/37 и ordinary push подтверждены. Initial/HMR REMOVE_ROUTES dev
warning в API36 Go58 не объявлен исправленным; stable auth roundtrip новых не дал.
Redirect experiment отменён, route protection unchanged; evidence .local/tmp/cx-04-20261027/.
CX-07 VERIFIED (`a473cb76`, exact remote SHA/GitHub identity): modules/search и mobile search/Screen/SearchField;
SQL tenant/RBAC/phone masking, bounded union candidates и migration027 (5 GIN).
Full814/814 app +88 Python/builds/probe PASS; actual10000-order indexed plans,
native20 search +4 Back regressions, components10/10 PASS. CI fix e6ad532d:
official signed PGDG client17; Actions40649697058 SUCCESS815 app/88 Python/builds.
CX-05 VERIFIED (`2aa7fac4`): absolute approval links/reused ShareLink, backend15/mobile14 PASS;
final full823/823 +88 Python/builds/probe PASS после удаления raw capability
из mutation data; native11/11 +screenshots/actual resolver render PASS. Feature
2aa7fac4 опубликован/exact remote/GitHub identity подтверждены; CI40672239631 SUCCESS823 app/88 Python/builds
(.local/quality/cx05-approval-links/, .local/tmp/cx05-native-verified/).
Ранний Go58 startup показал expo-core EventEmitter/globalThis.expo bootstrap error;
после cold restart UI работал, первопричина не установлена. Native UIAutomator —
только один reader; competing diagnostic instrumentation может завершить scenario137. Подробнее docs/global-search.md. CX-04 remote
confirmation/docs tip3ca8760a, code62689133; search work не попал в эти commits.
CX-11 VERIFIED: e8cbac28 published/exact remote/GitHub identity confirmed;
Actions40715732750 SUCCESS880 app/static quality/builds; local880/88 and native16/16. PD-010 defaults
and PD-011 NEW verbal after client decision confirmed. Additive028/029 add policies
and separate ManualApproval/causal customerDecisionId; prior migrations unchanged.
Organization→Repair transition locks/live reauth, exact shared payment balance,
scoped preview/blocked choices/reason, owner PATCH merge and technician estimate flag.
Final full880/880 (152unit/435integration/293baseline)+88Python/builds/probe PASS
(.local/quality/20261028-200545-c362ffcc/). Native16/16 API36/Go58 includes consent,
debt reason/audit, ru/kk/en × themes and corrected exact KZT/Almaty presentation
(.local/tmp/cx11-native-final/). Owned fixture/Metro/AVD stopped exit0; feature push confirmed.
Original test engine setup timeouts:3473 retained schemas/host swap observed, exact
slowdown cause unproven; no data removed. Current QA uses private
.local/tmp/cx11-validation/exec.py + owned loopback PostgreSQL/same local image,
retained named volume/0600 config. Fresh engine is running; original4 services retained.
Failed gates/native attempts preserved in .local/quality/cx11-policies/ and
.local/tmp/cx11-native/. ADR-069 owns boundaries/rollout. No phone/iOS/prod proof.
Notification Event/Delivery.availableAt теперь DB-generated CURRENT_TIMESTAMP
(новая additive migration025, ADR-064): исправляется подтверждённый clock mismatch
с SQL NOW(), explicit retry times не изменены. PostgreSQL signal11 — отдельный риск.
Private caches/evidence — .local/; исторический .codex-progress перенесён в .local/archive/legacy-runner/,
receipts/attestation не переписаны. Архив: docs/archive/legacy-development/README.md.
Ни одна CX не VERIFIED только из-за регистрации; legacy36 задач — baseline.

Foundation contracts: shared health/error schemas и Axios subpath `@ustadesk/shared/client`;
mobile API wrapper сохраняет прежние imports/default ENV. ADR-009. Stage-01
acceptance проверяет реальный client → Express → PostgreSQL и ошибки.
OpenAPI method/path parity с mounted Express routes и documented portal/file HTTP
проверяет tests/integration/openapi-contract.test.js; REST prefix /api/v1, health /health.
Mobile dev dependency AJV 8 удовлетворяет optional resolver peer; ESLint сохраняет
AJV 6. Реальные RHF/Zod form contracts: tests/unit/mobile-form-contract.test.js, ADR-037.
Prisma CLI/config 6.19.3 uses scoped deepmerge-ts 8.0.2 override (ADR-038): safe
cycle handling, config loader/CLI regressions in tests/unit/dependency-security.test.js.

Продукт: управление ремонтом мастерской. Стек принят: React Native/Expo/JavaScript,
Express, PostgreSQL/Prisma; React Web/Vite для клиентского портала.

Текущее техническое основание: npm workspaces, Node 24 LTS, ESLint/Vitest и shared
Zod validation (packages/shared/src/index.js). API: Express 5, Prisma 6/PostgreSQL, реальный GET /health, Organization/User/OrganizationMember/Session migrations,
Zod ENV, Pino redaction, единые ошибки и graceful shutdown. Mobile: Expo/Router 58,
React Native0.88/React19.3.0, пять вкладок, UI kit/light/dark, ru/kk/en (ru default),
Axios health и Query. Root test renderer и portal React/DOM закреплены на19.3.0
для одного React instance; Doctor20/20, ADR-050. Legacy query-string/decoder chain
удалена upstream Router58; CLI Zod3/node-forge High остаются открытыми в SECURITY.md.
CLI58 Zod4 override отвергнут: реальный MCP tunnel0.2.3/0.2.4 теряет command
schema при serialization, хотя direct CLI tests/export проходят. ADR-051;
tests/compat/expo-mcp-schema.mjs — offline gate, без start/connect/внешней отправки.
Mobile orders: fixed search/create/filter header and filter sheet; repair detail
uses retained section panels (draft/retry keys survive section changes), More has
separate account/inbox/scanner/settings. Auth consumes real safe-area insets;
root owns StatusBar. ADR-039, docs/navigation.md; native checks in tests/native/.
Preferences: validated ru/kk/en + system/light/dark, versioned separate SecureStore
record; portable controller preferences.js, native adapter preferences-native.js.
Root hydrates before auth UI, writes serialized, storage failures have retry;
no session/PII in record. ADR-040; real storage tests in mobile-preferences.test.js.
Presentation: shared/presentation owns exact KZT ↔ integer-tiyn conversion,
ru/kk/en money/document labels and explicit Asia/Almaty display instants (ADR-041).
Mobile MoneyInput retains decimal drafts; API amounts/ISO timestamps stay unchanged.
Private histories/dashboard add nullable tenant-scoped actorName; PUBLIC excludes it.
Подробности и локальные API адреса: docs/navigation.md. Portal: docs/customer-portal.md;
identity API register/login/me, refresh rotation/reuse, session list/revoke/logout и
password recovery и membership switch реализованы в modules/auth; settings/members/
one-use Mailpit invitations — modules/organizations, employee queries/mutations —
modules/members (ADR-010/011/012, docs/auth.md).
Owner mutations and authenticated invitation acceptance reauthenticate on the
transaction after Organization lock, pin source user/member/tenant and explicitly
use ReadCommitted (ADR-056). Invitation acceptance validates the original source
context, which may differ from its destination; anonymous new-account flow stays.
Payments/refunds/discounts recheck live session/membership/role inside the transaction
after each Organization→Repair lock wait, before lookup/replay/write (ADR-052).
Root writes force ReadCommitted; composed snapshot transactions fail before writes.
financial-access-race.test.js proves queued revocation with real HTTP/PG blockers.
Inventory catalog/supplier/stock movement writes and repair intake also recheck
the pinned tenant/actor and live role/session after Organization lock, using
transaction-bound auth and explicit ReadCommitted (ADR-053).
Reservations use the transaction connection for auth after both locks and explicit
ReadCommitted (ADR-054): one-connection writes/replays work, unassigned technician
gets404 without effects; assigned technician remains allowed after admin downgrade.
Journal transition/work/assignment auth also uses its transaction connection and
explicit ReadCommitted; post-lock scope pins tenant/actor and reads current role,
assignment and status (ADR-055). Pool1/foreign/snapshot waits are covered by
repair-journal-access-race.test.js; other module lock helpers still need review.
Recovery SMTP: local Mailpit default, remote только validated authenticated TLS opt-in
(ADR-063, docs/integrations.md); tests требуют local MAILPIT_URL.
Startup validates JWT secret >=32. Recovery responds before lookup/SMTP: bounded
volatile queue, safe failure codes, graceful drain, no delivery promise across
crash (ADR-035). SMTP outage does not alter status/body by account existence;
transport waiting is off-response; undelivered resets are consumed.
Mobile auth: src/auth/session.js — portable controller, runtime.js — SecureStore/Query;
app/(protected) — защищённые вкладки, /login — RHF/shared Zod формы.
Refresh single-flight, /me hydration, foreground/60s validation, logout и switch очищают cache.
«Ещё» — роли сотрудников, приглашения, организации и сессии. Тесты используют только TEST_DATABASE_URL
(loopback, /ustadesk_test). Compose сохраняет прежний project name и volumes (docs/development.md). ADR-007; целевая ERD и инварианты
в docs/erd.md и docs/invariants.md. CX статусы и критерии брать из docs/product/TASK_STATUS.md. Не считать
планируемую строку MODULE_MAP доказательством наличия модуля. Для продолжения:
CX card/dependencies → нужная строка MODULE_MAP → git status/diff/частичная работа
→ относящиеся файлы/решения → реальные scoped tests и quality checks.

Значимые соглашения: docs/DECISIONS.md; архитектура: docs/architecture.md;
API: docs/api-contract.md и точный контракт в плане. PRODUCT_SPEC.md читать по модулю.

Локальная среда подготовки: Node 24 доступен через Homebrew node@24/bin; обычный
PATH может выбирать старый неисправный Node. Глобальные config/auth не изменять. Dev services и private ENV предоставляет
scripts/dev/local.py; полные реальные gates — scripts/quality/check.py.
TMPDIR/TMPPREFIX/caches направлены в .local, без legacy runner.

Память хранит только устойчивые технические факты, ссылки и незавершённые технические
риски. Не хранить secrets, ENV значения, PII, полные логи, транскрипты, копии state
или перечень всех выполненных задач. После задачи менять только затронутые сведения.

CRM customers реализован: modules/customers — scoped OWNER/ADMINISTRATOR CRUD/search/archive, shared Zod, duplicate phone warnings. Devices реализован в modules/devices: composite customer/tenant FK, CRUD/search/archive, те же роли. Обе CRM write paths после Organization lock повторно проверяют live session/role и pinned user/member/tenant через tx, явно ReadCommitted (ADR-057). Device reassignment при существующей истории409 DEVICE_HAS_REPAIRS; обычные поля и pre-history transfer разрешены, общий lock с intake сохраняет composite FK. Mobile CRM: src/crm/{model.js,screen.jsx}, customers route — списки/формы клиентов и их устройств, shared Zod/RHF, tenant Query keys, debounce и архив. Карточки запрашивают scoped /{id}/history: latest 100 persisted RepairOrder.

Repairs intake/list/get: modules/repairs; mobile src/repairs form/list.
RepairOrder/RepairCounter migration 202610230006_repairs; tenant/year allocation
and requestId retry share the Organization transaction lock. Dedicated test DB
migrate deploy and HTTP/concurrency gates pass. CRM history reads scoped persisted orders. ADR-015; docs/stages/04.md.

Repairs workflow/journal API: workflow.js explicit edges/reasoned returns; RepairOrder row lock and atomic StatusHistory/AuditLog. RepairWork PRIVATE/PUBLIC; public projection excludes internal status comments and actors. Assigned technician scope; OWNER-only audit. Migration 202610230007_repair_journal; ADR-016, docs/stages/04.md.


Private repair photos: modules/attachments; Attachment migration 202610230008_attachments. Raw bounded images re-encoded by sharp, configured private S3 adapter (local default), 60s ACL-gated presigned GET, requestId retries. Revoke/audit/AttachmentDeletion atomic; deletion-worker uses fenced persisted jobs/max 5 attempts (migration 202610240024, ADR-034). Already issued URLs survive until their TTL or physical deletion. Mobile src/repairs/attachments.jsx picker/camera/upload panel. ADR-017 and docs/stages/04.md cover capability TTL, device S3 reachability and crash orphan limitation.

Repair workplace: GET /repairs/workspace (assigned TECHNICIAN scope, composable filters),
PATCH /{id}/assignment (admin, repair lock + audit), GET /repairs/dashboard?days=7|30
(real snapshot counts/UTC chart/urgent/actions). Legacy GET /repairs stays admin-only.
Mobile screen/workplace/dashboard consume these endpoints, server-provided permitted
transitions, journal and photos; home is real repair overview. No new migration.

Diagnostics: modules/diagnostics — append-only POST /diagnostics (DIAGNOSIS only), GET /repairs/{id}/diagnostics; tenant/admin or assigned TECHNICIAN, atomic audit, optional requestId retry. Migration 202610230009_diagnostics, ADR-018; mobile src/repairs/diagnostics.jsx.

Vitest isolates each invocation in a fresh test_run_* schema of the configured
loopback ustadesk_test DB (ADR-019); config env propagates that URL to all workers.
Global setup applies real migrations; no schema/data teardown or rate-limit bypass.

Estimates: modules/estimates, migration 202610230010_estimates, immutable versions and scoped history; server BigInt totals/Decimal(16,0), mobile estimates.jsx. ADR-020. Approvals: modules/approvals, CustomerApproval migration 202610230011_approvals, ADR-021. Admin issue/revoke, assigned history, separate header capability, explicit decision/version/retry/audit; GET never consents. Additional identity verification unconfigured; portal approval UI описан ниже.
Diagnostics/estimates/approval private auth now uses the transaction connection
for writes/history. Post-lock scope pins user/member/tenant; revoke rechecks live
admin access after Repair lock. All five writes (including capability decision)
explicitly ReadCommitted; snapshot defaults no longer produce stale status/decision
SQL failures. Read-only histories/view stay RepeatableRead, ADR-058. Pool1 and
foreign/assigned scope/queued revoke/replay covered by diagnosis-approval-access-race.test.js.

Mobile diagnostic/estimate flow: src/repairs/estimate-workflow.jsx composes real histories, current-version decision and server-permitted explicit status transitions; estimate-flow.js owns presentation and transport retry keys. Clarification returns require a shared-schema reason; no staff impersonation of customer decisions. Stage-05 acceptance covers the complete flow.

Inventory/suppliers and receipt/adjustment: modules/inventory + stock-movements,
mobile src/inventory/screen.jsx; migration 202610230012_inventory. Organization lock,
required Idempotency-Key, Decimal strings/BigInt carrying value, append-only API,
composite tenant FK/checks. ADR-022/023; docs/stages/06.md. Reservations implemented
in inventory/reservations.js, migration 202610230013_reservations: tenant lock then
repair lock; reserve/consume/release + operation/audit atomic. Closing orders rejects
active reservations; explicit release/consume required. Mobile repairs/parts.jsx.
All stock writers must share the tenant lock and respect reservedQuantity.

Manual finances: modules/payments, mobile repairs/payments.jsx; ADR-024.
Payment/Refund/RepairDiscount, exact tiyn string balances, admin-only, immutable
ledger + audit + operation-scoped retries under Organization → Repair lock.
Latest estimate (else intake/zero) is provisional price; estimates below recorded
discounts conflict. Migration 202610230014_payments has immutability triggers;
maintenance reviewed the full SQL and pinned its exact SHA-256 in verify.py.
Any byte change or other procedural SQL still requires review. Do not rewrite applied SQL.

Reports: modules/reports, admin-only GET /reports/financial and
/reports/stock-reconciliation, RepeatableRead, exact tiyn. Mobile repairs/reports.jsx
on dashboard; ADR-025 defines lifetime delivered revenue vs cash, saved parts cost,
WIP and cancelled-order treatment. No payroll/overhead or period reporting.
Financial report aggregates tenant-scoped journals in PostgreSQL numeric, returning
one row of tiyn strings; no full-history materialization in Node (ADR-042).
Each journal is grouped before joining, preserving per-order debt/credit and saved
CONSUME costs. Reconciliation fetches only page scalars and SQL numeric totals
for those tenant item IDs (ADR-043), with page/ledgers/count in RepeatableRead.
Signed drift remains read-only; Node no longer loads either report’s journals.

Tracking: modules/public, PublicTrackingToken migration 202610230015_tracking;
admin tenant issue/revoke, random 32-byte hash-at-rest capability, 1–30d scope,
PostgreSQL IP limiter. Public allowlist only number/status/device; ADR-026.
Portal UI/customer QR implemented in apps/customer-web; configured absolute
PORTAL_ORIGIN/tracking/{token} с CX-04, одноразовый intake response и явная rotation.
Separate /public/tracking/{token}/portal adds latest estimate and opt-in files;
Attachment/Document customerVisible defaults false, admin tenant publication/audit,
live capability byte proxy (no S3 URLs), migration 202610230017; ADR-028.
ADR-060: tracking issue/revoke/visibility recheck pinned admin via transaction
after scoped Repair lock, explicitly ReadCommitted. Portal data rechecks live
capability after reads; bytes after S3 require one fresh capability+file filter
before SHA errors/release. Basic view also checks expiry after lookup. No SQL
spans S3; wire/TTL/limiter/consent unchanged. tracking-access-race.test.js.
Documents: modules/documents, six PDF types/ru-kk-en embedded Noto Sans;
Document migration 202610230016_documents, RepeatableRead immutable API snapshot,
private S3 bytes+SHA-256 and live admin tenant download, optional requestId retry.
ADR-059: attachment upload/revoke use transaction auth/pinned member-tenant and
ReadCommitted; photo URL release rechecks ACL after signing/setup. PDF capture
stays RepeatableRead with fresh auth before receipt/render; final persistence
rechecks admin after Organization lock in ReadCommitted. Download checks admin
before/after audit insert in ReadCommitted after S3 GET, rolling audit back on
delayed denial. No SQL spans S3; old URL TTL/snapshot/compensation stay.
Organization settings support optional requisites; docs/documents.md, ADR-027.

Portal approval: `/approval/{id}#capability`, issued relative URL in approvals;
explicit version-bound action/stable retry key/public IP limiter. Camera staff
locator uses authenticated GET /documents/{id}; customer QR stays separate.
Portal `/details`: deadline/status events/explicit workshop publicContact;
nullable settings migration 202610230018. ADR-029; docs/customer-portal.md.

Notifications: modules/notifications — recipient transactional outbox from repair
assignment/status and approval decisions; local inbox worker starts with API,
30s fenced lease/5 attempts, atomic receipt/history, own-member tenant REST.
Worker yields between active inbox/channel cycles, idle/error wait250ms; stop
finishes in-flight work and checks before new claims. Minute scheduled scan keeps
the Organization lock; LOW_STOCK uses parameterized INSERT SELECT (ADR-046).
DEADLINE reads id/expectedAt in keyset pages100 and bulk-enqueues with live
status/deadline/recipient checks, preserving JS ISO keys (ADR-047). Per-pair
upserts/full repair objects are gone. Tenant traversal uses id-only keyset pages100,
continues after per-tenant rollback and rethrows the first error; stop checks before
the next tenant (ADR-048). Worker drains one inbox/channel pair between settled
tenant transactions, throttling idle/error attempts250ms (ADR-049). No parallel
scan/delivery loops; a single slow tenant or SMTP still delays the next drain.
See audit/REMEDIATION_14.md; no general latency guarantee.
Migration 202610230019; ADR-030, docs/notifications.md. Channel delivery adds
202610230020_notification_delivery: separate Mailpit SMTP intents/lease/history,
Expo terminal UNCONFIGURED, WhatsApp link-only REST, ru/kk/en templates, owner
channel settings and mobile history (ADR-031). SMTP is at-least-once across crash;
no external sending; Socket.IO uses recipient committed outbox hints plus bounded REST-visible intake IDs (ADR-036). One sequential dispatcher batches <=128 credentials, live auth before/after parameterized per-scope reads, no permission TTL cache/idle SQL (ADR-045). Socket expiry and independent sequence/dedup remain; reconnect requires REST (docs/synchronization.md). Mobile adds reconnect/foreground REST resync and tenant Query invalidation. Failed mutations execute immediately without offline queue; forms retain drafts. notifications/scheduled.js adds minute-scanned DEADLINE/LOW_STOCK producers (ADR-033).

REST security headers применяются до всех parsers/routes; CORS grants отсутствуют,
portal same-origin proxy. Security review/остаточные dependency findings: docs/SECURITY.md.
Vitest 4.1.12 устраняет critical tinypool chain; root include tests/tasks сохранён.

Рабочий список ремонтов: migration 202610240023_workspace_performance — mixed-order
B-tree и public.pg_trgm GIN; rollout требует extension privilege и окна CREATE INDEX.
Mobile repair search debounce 350ms/list staleTime 15s; mutation/reconnect invalidation
сохранены. Замеры и GIN pending-list caveat: docs/stages/09.md.

Локальная эксплуатация: docs/OPERATIONS.md, PILOT_CHECKLIST.md; restore-drill.js
восстанавливает только синтетическую isolated test schema в новую localhost DB,
не очищает исходные данные. Dump/restore connections use session-only parallel
query0 to avoid catalog-query /dev/shm exhaustion; server settings stay unchanged.
CI lint/tests/build без deploy; S3 recovery/device
и production остаются отдельными ручными проверками.
