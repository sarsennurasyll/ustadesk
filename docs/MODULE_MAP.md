# UstaDesk — карта модулей

Foundation contracts реализованы: packages/shared/src/{index,client}.js — Zod
health/error/enums и Axios client; API и mobile потребляют health schema/client.
Проверки: tests/tasks/task-01-04.test.js, tests/acceptance/stage-01.test.js.

Фактически существуют автоматизация, ТЗ и документация. Ниже приложения/модули
**планируются**, пока соответствующие исходники и проверки не созданы. После изменения
обновлять только затронутую строку: реальные entrypoints, owner и зависимости.

| Модуль / владелец | Целевые пути | Зависимости / этап |
|---|---|---|
| Workspace и shared validation (реализованы) | package.json, eslint.config.js, vitest.config.js, packages/shared/src/{index,client}.js, tests/unit/validation.test.js, tests/tasks/task-01-01.test.js | Zod health/error/enums, Axios subpath; manifests apps/mobile, apps/customer-web, services/api; docs/openapi.json |
| API foundation (реализован) | services/api/src/{server,app,config,logger}.js, infrastructure/compose.yaml, docs/openapi.json | Express 5, Prisma 6, Zod, Pino; GET /health, без tenant endpoints |
| Mobile shell/auth (реализованы), business screens (планируются) | apps/mobile/app/{_layout,login}.jsx, app/(protected)/, src/auth/{session,runtime,form,access-panel}.{js,jsx}, src/{api,ui,i18n}/, preferences.js; docs/navigation.md | Expo 55, SecureStore hydration, single-flight refresh, protected routes, RHF/shared Zod, Query tenant cache; staff/invites/sessions; light/dark и ru/kk/en |
| Identity / tenant policy (02-01–02-03 реализованы) | services/api/src/modules/auth/{routes,service,mail,rate-limit}.js, modules/organizations/{routes,service}.js, modules/members/service.js | register/login/me, rotation/reuse, sessions/recovery; PostgreSQL limiter, loopback Mailpit; settings/members, one-use Mailpit invites, membership switch; OWNER mutations |
| CRM: customers, devices и mobile UI реализованы | services/api/src/modules/{customers,devices}/{routes,service}.js; packages/shared/src/index.js; apps/mobile/src/crm/{model.js,screen.jsx} | Customer/Device CRUD/archive/search, scoped persisted RepairOrder history (latest 100), composite customer/tenant FK; OWNER/ADMINISTRATOR; 03-01/03-02 |
| Repairs intake/workflow/journal/workplace/dashboard, private attachments и mobile UI реализованы | services/api/src/modules/repairs/{routes,service,workflow}.js; apps/mobile/src/repairs/{model.js,screen.jsx,workplace.jsx,dashboard.jsx}; migration 202610230006_repairs | CRM, shared schemas, tenant/year counter, ADR-015; StatusHistory/RepairWork/AuditLog, assigned technician scope, migration 202610230007_repair_journal, ADR-016; modules/attachments/{routes,service,image,storage}.js, mobile src/repairs/attachments.jsx, Attachment migration 202610230008_attachments, local S3/sharp, ADR-017; 04-01–04-04; workspace assigned TECHNICIAN queue, assignment audit, real UTC 7/30 dashboard |
| Diagnostics, estimates и approval реализованы | services/api/src/modules/diagnostics/{routes,service}.js; apps/mobile/src/repairs/diagnostics.jsx; services/api/src/modules/estimates/{routes,service}.js; apps/mobile/src/repairs/estimates.jsx; shared diagnosticCreate/estimateCreateSchema | repairs, Diagnostic migration 202610230009_diagnostics, tenant/assigned technician, DIAGNOSIS-only append/history/audit/requestId; 05-01/05-02; Estimate/EstimateItem immutable versions/server totals/requestId; modules/approvals/{routes,service}.js, mobile approvals.jsx и estimate-workflow.jsx/estimate-flow.js (связный процесс, reasoned transitions, retry keys), CustomerApproval migration 202610230011_approvals, ADR-021; scoped expiring capability/explicit decisions/audit |
| Inventory/Supplier, receipt/adjustment и reserve/consume/release реализованы | services/api/src/modules/inventory/{routes,service,reservations}.js; services/api/src/modules/stock-movements/service.js; apps/mobile/src/inventory/screen.jsx; apps/mobile/src/repairs/parts.jsx; migrations 202610230012_inventory/202610230013_reservations | tenant FK/checks, Organization → Repair lock + key/payload, Decimal carrying value; ADR-022/023 |
| Payments и reports реализованы (ADR-024/025) | services/api/src/modules/payments/{routes,service}.js; services/api/src/modules/reports/{routes,service}.js; apps/mobile/src/repairs/{payments,reports}.jsx; migration 202610230014_payments | Payment/Refund/RepairDiscount append-only ledger, scoped admin, integer tiyn, Organization → Repair lock, ADR-024; migration procedural SQL requires runner review |
| Public tracking и PDF реализованы | services/api/src/modules/public/{routes,service}.js; modules/documents/{routes,service,pdf}.js | PublicTrackingToken migration 202610230015_tracking; Document migration 202610230016_documents, private local S3, six PDF/Noto Sans/snapshot/live ACL; repairs/estimates/payments, shared schemas, auth/PostgreSQL limiter; ADR-026/027; 07-01/07-02 |
| Customer portal реализован | apps/customer-web/{index.html,vite.config.js,src/}; services/api/src/modules/public/{routes,service}.js | React/Vite read-only tracking QR, ru/kk/en; opt-in Attachment/Document customerVisible, live capability file proxy; migration 202610230017_portal_visibility; ADR-028; docs/customer-portal.md |
| Outbox / notifications | services/api/src/modules/notifications/ | domain transaction, Mailpit/unconfigured adapters; 08 |
| Socket / resync | services/api/src/, apps/mobile/src/ | membership, expiry, REST/Query invalidation; 08 |
| Schema / migrations (Organization/User/OrganizationMember/Session/RefreshUse/PasswordReset/AuthRateLimit/Invitation/OrganizationSettings/Customer/Device/RepairOrder/RepairCounter/RepairStatusHistory/RepairWork/AuditLog/Attachment/Diagnostic/InventoryItem/Supplier/StockMovement реализованы) | services/api/prisma/schema.prisma, services/api/prisma/migrations/ | Prisma 6, PostgreSQL; остальные entities планируются |
| Quality / operations / CI | tests/{unit,integration,tasks,acceptance}/, .github/workflows/ | full business flow, no deploy; 09 |
| Runner (реализован) | auto-codex.sh, scripts/automation/{runner,tasks,github_sync}.py | protected manifests, local state, fixed branch |
| Independent gates (реализованы) | scripts/automation/{verify,verify_tasks,probe}.py | real API/DB/builds при будущем run |
| Skills routing (настроен) | .agents/skills/, scripts/automation/skills.py, .codex-progress/skills-routing.json | task ID → 2–4 selected entrypoints |

Начать с строки своего модуля, git status и связанного diff, затем перейти к реальным
вызывающим/вызываемым файлам. Не читать все source trees ради поиска владельца.
