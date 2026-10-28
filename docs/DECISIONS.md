# UstaDesk — принятые технические решения

## ADR-009 — Общий клиент foundation (accepted)

`@ustadesk/shared/client` содержит Axios origin/timeout и Zod health parsing;
mobile сохраняет ENV и default client в своём wrapper, portal может использовать
тот же subpath. Альтернатива — копировать mobile client в portal — дублирует
проверки wire response. Основной shared entrypoint остаётся без Axios imports.
API использует ту же health schema; policy и Prisma остаются на сервере.

Эти решения приняты для будущей реализации; отметки о выполнении принадлежат runner.

| ID | Решение | Причина / альтернатива | Следствие |
|---|---|---|---|
| ADR-001 | React Native + Expo + JavaScript/JSX | Выбор пользователя; TypeScript и отдельный native stack не выбраны | Следовать установленному SDK, сохранять Android export и честные device limitations |
| ADR-002 | Express + PostgreSQL + Prisma, модульный monorepo | Выбор пользователя; BaaS/Appwrite не используются | API владеет policy и бизнес-операциями, PostgreSQL — истина |
| ADR-003 | Tenant scope через membership и серверные policies | Один клиентский organizationId не доказывает доступ | Проверять вложенные связи, публичные capabilities и socket rooms |
| ADR-004 | Ledger и atomic/idempotent операции для денег/склада | Перезапись остатков/платежей теряет историю и создаёт гонки | Уникальные ключи, транзакции, отдельные refunds, реальные concurrency tests |
| ADR-005 | 9 этапов / 36 задач; runner владеет commit/push/state | Независимые ephemeral sessions и восстановление после сбоев | Skills дают процедуры, не заменяют gates или GitHubSync |
| ADR-006 | Восемь локальных instruction-only Skills, выбор 2–4 | Широкие bundles дублируют runner или предлагают другой стек/внешние действия | Нет plugin install/hooks/MCP, обновление после review локальных файлов |
| ADR-007 (accepted) | npm workspaces, Node 24 LTS, ESM; shared Zod без backend imports | Единый lockfile и проверяемые contracts; отдельные репозитории/дубли схем увеличивают рассогласование | apps/mobile, apps/customer-web и services/api зависят от shared; только API авторизует и выполняет транзакции; manifests не означают работающие приложения |

Для нового решения добавлять короткую запись: ID, статус accepted/superseded,
причина, реальная альтернатива, затронутые модули/контракт и последствия. Не вести
историю обсуждений. Изменение принятого решения требует технического основания и
проверки зависимостей в рамках текущей задачи.


## ADR-008 — API foundation и локальная инфраструктура

Принято: Express 5 и Prisma 6.19 под Node 24; lockfile фиксирует установленные версии.
Prisma 6 сохраняет schema datasource URL и привычный client API runner, без перехода
на иной config/driver adapter в этой подзадаче. Альтернатива — смена Prisma major —
потребовала бы изменения bootstrap и независимых контрактов без нужды для health.
Organization — единственная фактическая модель; остальные добавляются миграциями.

infrastructure/compose.yaml включает доверенный runner compose вместо дублирования
его сервисов. Альтернатива — отдельный compose project — создаёт параллельные volumes
и базы. Следствие: использовать project runner; lifecycle полностью остаётся runner.

## ADR-010 — Identity и session scope (accepted)

Session ссылается на OrganizationMember, который FK связывает User/Organization;
JWT содержит subject и sid, а каждый protected запрос повторно проверяет DB state.
Альтернатива — доверять organizationId/role из JWT — сохраняла бы устаревшие права
после отзыва membership. Следствие: одна активная organization на session, актуальная
роль из базы и немедленное действие revokedAt/active. Refresh — opaque случайный
секрет с SHA-256 digest; rotation/exchange реализованы в 02-02 (ADR-011).

## ADR-011 — Rotation history и сериализация восстановления (accepted)

Session сохраняет ID и абсолютный срок при rotation, RefreshUse хранит прежние
digest. Replay отзывает всю сессию; committed revoke предшествует 401. Альтернатива
с удалением прежнего digest теряла бы обнаружение replay; grace window сознательно
не используется. Следствие: клиент сериализует refresh, ambiguous retry требует login.
Login/refresh/recovery/reset используют User row lock; reset атомарно потребляет
tokens, меняет hash и отзывает все user sessions. PasswordReset хранит только digest,
expiry/consumedAt. AuthRateLimit — atomic PostgreSQL fixed window вместо process
memory, чтобы несколько workers не обходили лимиты. Отдельный Redis не требуется.
Mailpit adapter выполняется вне transaction и принимает только loopback; SMTP
failure инвалидирует недоставленный token. Внешняя доставка не реализована.

## ADR-012 — Owner policy и приглашения membership (accepted)

Организации владеют общей tenant/owner policy; предусмотренный планом members
module владеет запросами/изменением сотрудников и использует эту policy без дублирования.
Управление сотрудниками/settings/invitations принадлежит OWNER; ADMINISTRATOR
читает members, TECHNICIAN — только settings/organization. OWNER target защищён:
передача владения потребует отдельного контракта. Альтернатива с правом администратора
назначать роли расширяла бы его обязанности сверх ТЗ. Все owner mutations и accept
сериализуются Organization lock, с повторной проверкой actor; composite creator FK
закрепляет tenant в PostgreSQL. Invitation хранит digest/expiry/consume/revoke;
новый пользователь создаётся атомарно с membership, существующий обязан подтвердить
свой аккаунт Bearer session. Альтернатива смены существующего password по invite token
создавала бы takeover. SMTP только Mailpit вне transaction, failure отзывает token.
Смена организации заменяет session под User lock вместо изменения membershipId
существующей сессии: прежний JWT не получает доступ к другому tenant. Следствие:
клиент сохраняет новую пару tokens атомарно; потерянный ответ требует login.

## ADR-013 — Клиенты: архив и предупреждения дублей
Общий справочник доступен OWNER/ADMINISTRATOR; TECHNICIAN не получает контакты всех клиентов. Телефон не unique: разрешённые дубли с warning, включая архив, без auto merge. Альтернатива unique phone мешала бы общим контактам. Tenant writes используют Organization row lock для согласованных concurrent warnings. DELETE архивирует повторяемо; PATCH архива конфликтует. POST не идемпотентен. Composite tenant key готовит Device relation без реализации 03-02.

## ADR-014 — Устройства и tenant-safe связь с клиентом
Device принадлежит обязательному Customer того же tenant: composite FK закрепляет запрет cross-tenant независимо от HTTP. Альтернатива с одиночным customerId FK оставляла бы инвариант только приложению. Общий Organization lock сериализует association с customer archive; новые связи с архивом отвергаются, существующие сохраняются. Архивирование вместо удаления сохраняет данные для будущих обращений (03-04); PATCH архива конфликтует. Type — ограниченная непустая строка (включая SMARTPHONE), serialNumber необязателен и не unique: без бизнес-требования уникальности нельзя блокировать повторяющиеся/неизвестные номера.

## ADR-015 — Транзакционный приём ремонта
RepairOrder использует composite device/customer/tenant FK и tenant member FK.
Альтернатива одиночным FK оставляла бы tenant consistency только в приложении.
Приём использует существующий Organization lock, общий с CRM/member mutations,
и tenant/year RepairCounter; count()+1 отвергнут из-за гонки. UTC определяет год.
Необязательный requestId сохраняет прежний POST contract probe; mobile отправляет
UUID для безопасного повтора draft, fingerprint mismatch даёт 409.
Последствия: tenant writes сериализованы; preliminary price не финансовая операция;
изменение customer устройства с существующим заказом ограничено FK.
Additive migration применена на выделенной test DB; concurrent HTTP/DB gates подтверждены.

## ADR-016 — Управляемый workflow и журнал ремонта
Причина: конкурентные статусы должны иметь единую историю и явный возврат с причиной. Существующий repairs owns workflow.js; row lock заказа + history/audit в одной транзакции вместо несогласованных отдельных writes. Optional expectedStatus предотвращает потерю изменения при stale запросе. Composite order/actor/tenant FK защищают связи. Assigned technician policy применяется и к journal. PRIVATE default; PUBLIC projection allowlist исключает status comments/actors. API append-only; SQL администратор сохраняет полномочия. Терминальные состояния не открываются; исправление через новый заказ. Подробная таблица рёбер и retry semantics в docs/stages/04.md.


## ADR-017 — Приватные фотографии ремонта
Причина: MIME клиента и имя файла не доказывают безопасность содержимого. API принимает ограниченный raw image, sharp декодирует и пересжимает без EXIF/GPS перед приватным local S3 PUT; альтернатива прямой presigned upload оставляла бы непроверенные bytes в bucket. Metadata и аудит атомарны в PostgreSQL, composite tenant FK; external PUT вне транзакции, компенсация loser/rollback, crash orphan возможен. Короткий 60s presigned GET выдаётся только после live repair/attachment ACL (assigned technician policy); session revoke не отзывает уже выданную bearer URL до TTL. DELETE удаляет объект и отзывает metadata. Детали retry и partial failure — docs/stages/04.md.

## ADR-018 — Неизменяемая история диагностики
Причина: исправления findings/outcome должны сохранять автора и прежние результаты. Выбран append-only Diagnostic вместо перезаписи текущего результата; каждая запись является полной версией. Organization lock сериализует tenant requestId (включая повтор ключа для другого заказа), repair lock согласует статус/назначение с repairs workflow; audit в той же транзакции. Альтернатива отдельной таблицы revisions увеличивала бы объём для полного append-only результата без выигрыша. Следствие: исправление создаёт новую запись, история доступна назначенному мастеру; OWNER читает полный audit. DIAGNOSIS-only запись, outcome не вызывает переход автоматически.

## ADR-019 — Изоляция PostgreSQL между тестовыми прогонами
Накопительные проверки и повторы исчерпывали общий IP-лимит регистрации в public.
Каждый запуск Vitest получает уникальную схему test_run_* внутри выделенной
loopback ustadesk_test. Global setup создаёт только новую схему и выполняет
существующие migrate deploy; URL передаётся всем workers через test.env.
Соединения и перезапуски API в одном прогоне разделяют сохранённый limiter.
Лимиты production/API, доверие proxy headers и порог 300 не меняются.
Удаление limiter rows и отключение throttling отвергнуты: они скрывали бы дефекты.
Схемы не удаляются автоматически; test DB может расти, retention требует отдельного
решения. Без TEST_DATABASE_URL unit-only запуск не создаёт схемы.

## ADR-020 — Неизменяемые версии смет и точные суммы

05-02: owning module estimates; новый POST создаёт новую версию вместо PATCH строк. Это сохраняет прежнюю стоимость для последующего согласования; mutable draft в БД не нужен. Organization → RepairOrder locks повторяют существующий порядок diagnostics и сериализуют version/requestId вместе со сменой статуса/назначения. Audit записывается в той же транзакции. LABOR/PART, целые количества, BigInt расчёт → Decimal(16,0); ответ ограничен MAX_SAFE_INTEGER. Альтернатива float отклонена из-за округлений, BigInt в JSON — из-за несовместимости клиентов. Новые версии только DIAGNOSIS, статус не меняется; approval/challenge отдельно в 05-03.

## ADR-021 — отдельный approval capability (05-03)

CustomerApproval принадлежит modules/approvals; отдельный X-Approval-Token, не
tracking и не JWT. UUID challenge + domain-separated HMAC от server secret дают
непредсказуемый секрет и воспроизводимый issue retry без хранения plaintext.
В БД только SHA-256; rotation JWT secret инвалидирует выпущенные capabilities.
Альтернатива: plaintext token ради retries отвергнута. Срок — min(24h, estimate
expiry), новая выдача отзывает незавершённые challenges. Tenant/repair/version
estimate binding защищён composite FK. Issue admin-only; история admin/assigned
technician; decision — явный владелец capability, не сотрудник issuer.
Organization → RepairOrder locks совместимы с estimates/workflow; решение/аудит
атомарны. Audit actorId — сотрудник выдачи по существующему FK, details.principal
APPROVAL_CAPABILITY явно отделяет клиента; identity не считается проверенной.
Решения неизменяемы, точный retry возвращает receipt даже после expiry, остальные
повторы конфликтуют. GET ничего не пишет; переход статуса остаётся отдельным
staff workflow. Дополнительная проверка личности не подключена: запрос с
requiresIdentityVerification=true отклоняется; UI предупреждает о существенных
согласованиях. Юридическая подпись/доставка/публичный UI не заявляются.

## ADR-022 — Stock carrying value and append-only movements

06-01: inventory owns catalog/suppliers; stock-movements owns receipt/adjustment.
Tenant Organization row lock serializes balance+ledger+key in one transaction.
Alternative item-only locks require separate cross-item idempotency arbitration;
current tenant lock follows existing repair counters and avoids that race at the
cost of per-tenant stock write concurrency. Composite tenant FKs and bounds remain
in PostgreSQL. API ledger is append-only, corrections append; DB-owner maintenance
is outside this boundary (no procedural SQL in automatic additive migrations).
Carrying value is integer tiyn, positive deltas at supplied/reference purchase cost;
negative adjustment allocates floor(value × quantity / onHand), preserving exact
remaining value and removing all residual tiyn on the final unit. No floating
average is persisted. Future reservations must reuse this serialization boundary.
# ADR-023 — Резерв на заказ и явное завершение

StockReservation хранит количество и RESERVED/CONSUMED/RELEASED. Отдельный
ReservationOperation — append-only API receipt с причиной, actor, tenant key,
fingerprint и точной дельтой себестоимости. Баланс, операция и audit атомарны.
Organization lock общий со stock-movements, затем RepairOrder lock для исключения
гонки закрытия/резерва. Вместо скрытого автоматического освобождения закрытие
заказа возвращает ACTIVE_RESERVATIONS до явного release/consume; уже списанное
не возвращается на склад отменой. Это сохраняет осознанный учёт фактического расхода.
Assigned TECHNICIAN может работать со своими заказами; admin — со всеми tenant orders.
Отрицательные корректировки ограничены available. Consume использует прежнее
правило carrying value и хранит фактическую стоимость в ReservationOperation.
Reserve возвращает operation с reservationId, replay возвращает исходный receipt,
даже после завершения резерва; ключ scoped tenant+reservation operations.

## ADR-024 — Manual financial ledger and order balance

Payments belong to modules/payments, with separate Payment, linked Refund and
RepairDiscount append-only tables, composite order/actor/tenant FK and restrictive
relations. Manual CASH/BANK_TRANSFER/KASPI_MANUAL/OTHER bookkeeping only; no gateway.
OWNER/ADMINISTRATOR read/write; technicians have no finance permission. Each
operation uses tenant+operation key and actor/payload fingerprint, with atomic audit,
Organization → RepairOrder lock. Refunds are bounded by original payment minus refunds.
Discounts append a reasoned reduction bounded by remaining price. Current price is
latest estimate total, otherwise intake price or zero; this is a provisional balance,
not recognized revenue/profit (reports remain 06-04). New estimates below existing
discounts conflict. BigInt calculations and Decimal(16,0), integer tiyn string responses.
An advance above current price is credit, never negative debt. Unlike overwriting
payment totals, ledger entries preserve every receipt and refund. No external effects
occur on retry. UI retains original body/key until confirmed or a definite rejection.
Migration 202610230014_payments includes DB immutability triggers. Automatic migration
policy rejects procedural SQL and therefore requires runner maintenance review;
agent must not bypass the gate or rewrite an already test-applied migration.

## ADR-025 — Lifetime reports and stock reconciliation

Reports are read-only projections in modules/reports. Active OWNER/ADMINISTRATOR
membership determines tenant scope; RepeatableRead covers each complete response.
Existing ledgers persist the required values; no migration is needed.

Revenue is latest estimate (fallback intake price/zero) less immutable discounts
for DELIVERED orders only. Advances/receipts are cash. Refunds reduce cash and
increase debt/consume credit; they do not reverse earned revenue or return parts.
Commercial price reductions use explicit discounts. Debt and credit are summed
per order without offset across customers. CANCELLED/DECLINED have zero receivable;
retained net cash is refundable credit. The order finance endpoint remains a
provisional price/payment balance.

Cost uses saved CONSUME valueDeltaMinor, never current catalog prices.
Delivered and cancelled/declined consumed parts are expensed; other consumption
is work in progress. Gross profit = revenue minus expensed parts cost.
Labor is workshop work with zero recorded direct payroll cost in this model:
no wage/overhead ledger exists. This is parts-based gross profit, not net profit.
Cash-based revenue was rejected because advances are not earned revenue.
Period/general-ledger accounting needs its own model; this report is lifetime.

Reconciliation reconstructs physical/value from StockMovement plus CONSUME and
reserved quantity from active StockReservation. Signed differences are read-only.
Corrections use existing reasoned idempotent movements. Rows are paginated;
lifetime financial reads and nested ledger histories can grow and may require
measured SQL aggregation at larger scale. BigInt arithmetic, JSON tiyn strings.

## ADR-026 — отдельная read-only tracking capability

Tracking живёт в modules/public: 32 криптографически случайных bytes, в БД только
SHA-256, scope TRACKING_READ и 1–30d expiry/revoke. Composite repair/tenant FK.
Последовательный номер и staff JWT как публичная ссылка отвергнуты: номер угадываем,
JWT даёт лишние полномочия. Approval — отдельная capability, GET никогда не согласие.
Public select ограничен number/status/device; не сериализует внутренние relations.
Issue/revoke доступны tenant OWNER/ADMINISTRATOR, audit атомарен. POST создаёт новую
ссылку, raw token невосстановим; DELETE повторяем и не дублирует audit.
PostgreSQL limiter 120/IP/min учитывает malformed guesses и сохраняется при restart.
Express не доверяет forwarded IP; trusted proxy потребует отдельной настройки.
URL относительный /tracking/{token}, портал появится отдельно. No-store/no-referrer;
не логировать URL с capability на будущих proxy/portal границах.

## ADR-027 — сохранённый snapshot и ACL PDF

Шесть типов документов принадлежат modules/documents. Вместо генерации текущего
заказа при каждом скачивании сохраняются согласованный RepeatableRead snapshot
и PDF байты: изменения CRM/сметы/организации не переписывают выданный документ.
Деньги используют существующий financialBalance/BigInt. Noto Sans OFL из npm
встраивается PDFKit; glyph выбирается по font cmap, включая казахские буквы.
Реквизиты — optional nullable поле существующих organization settings, OWNER policy.

Вместо файловой публичной ссылки download идёт через Express с live session,
OWNER/ADMINISTRATOR и tenant query, затем проверкой SHA-256 и audit. PRIVATE
работы и контактные данные не входят в snapshot. QR — opaque staff document ID,
не capability; публичный customer QR/сканер появятся отдельно.
Внешние side effects вынесены из DB transaction: capture → render/upload →
metadata+audit под tenant lock. Concurrent requestId winner возвращает один PDF;
лишний объект удаляется, как и при откате DB. Crash orphan возможен только в
private storage; GC пока отсутствует. Snapshot неизменяем через API, системный
администратор БД остаётся доверенной границей; DB-level trigger не добавляется.

## ADR-028 — read-only portal и явная публикация файлов

Причина: TRACKING_READ должен показывать смету и разрешённые файлы, сохраняя
прежнюю минимальную tracking проекцию для её callers/probes. Новый `/portal`
расширяет owning public module; React/Vite не импортирует серверные зависимости.
Альтернатива — выдавать S3 presigned URLs: они оставляют окно доступа после revoke.
Выбран byte proxy с live token/scope/expiry/revoke и nested tenant/order opt-in
на каждый запрос; PDF SHA-256 проверяется, storage keys/URL не возвращаются.

Attachment/Document customerVisible default false. Только tenant admin явно
публикует/скрывает файл, атомарно с audit. Это разрешение на полный PDF snapshot,
который может содержать имя клиента; приватные файлы никогда не публикуются сами.
Последствие: proxy увеличивает API bandwidth, но revoke действует на новые запросы.
Полученные байты отозвать нельзя. Latest estimate явно помечена proposed/approved;
просмотр не предоставляет APPROVAL capability и не пишет решения. Customer QR
содержит только random tracking URL. Staff scanner/approval UI не входят в 07-03.

## ADR-029 — Portal approval capability and completion of public projection

Approval page uses `/approval/{id}#token` and sends X-Approval-Token only to the
existing approvals API. Reusing tracking scope would grant monetary consent to
read-only links; query tokens would enter server URLs. Fragment links remain
sensitive and must be shared deliberately; no delivery adapter or identity/legal
signature assertion. Exact retries retain requestId; edits start a new action.

Keep existing strict portal/tracking responses unchanged; add `/portal/details`
for deadline and allowlisted latest 100 status events. Workshop contact is an
explicit nullable OWNER setting, not inferred from private identities/requisites.
One additive column migration. Staff QR resolves only an opaque document locator
through live admin tenant lookup; Camera never follows arbitrary decoded URLs.

## ADR-030 — Recipient outbox и атомарный локальный inbox

Причина: доменная запись должна переживать сбой доставки, а повтор consumer не
должен создавать второе уведомление. Решение: NotificationEvent на membership,
composite tenant FK на получателя/заказ, уникальный доменный dedup key; отдельные
NotificationAttempt и уникальный Notification.eventId. Claim через SKIP LOCKED,
30s lease + fencing, пять попыток с backoff. Локальная квитанция и terminal update
атомарны. Альтернатива синхронной доставки из доменного запроса отвергнута из-за
неопределённого результата при сбое. Последствие: API показывает queued/failed
историю, DELIVERED относится только к inbox; внешние каналы потребуют собственных
идемпотентных адаптеров/квитанций и не должны вызываться внутри DB transaction.

## ADR-031 — Локальные каналы отдельно от inbox

NotificationDelivery создаётся атомарно с inbox receipt, unique eventId/channel.
Альтернатива email внутри inbox transaction отвергнута: SMTP нельзя откатить.
Отдельный worker имеет 30s lease/token, пять попыток и backoff 1/2/4/8s;
перехват просроченной аренды фиксирует ABANDONED. Результат транспорта сохраняется
только владельцем живой аренды. SMTP at-least-once: падение после приёма Mailpit
может дать повтор, стабильный Message-ID не является exactly-once гарантией.
Raw transport errors не сохраняются; только MAIL_UNAVAILABLE. Доставка означает
приём локальным Mailpit, а не прочтение письма или внешнюю доставку.

Оба канала default false в OrganizationSettings; OWNER меняет настройки через
существующий tenant endpoint. При создании intent фиксируется locale, при отправке
повторно проверяются канал и active recipient; отключение даёт SKIPPED. Старые inbox
не backfill. Expo всегда terminal UNCONFIGURED, даже с ключами. WhatsApp endpoint
проверяет own-recipient ACL и возвращает только generic localized deep link;
не добавляет доставку. Mobile показывает отдельные состояния inbox/каналов.

## ADR-032 — Recipient Socket.IO invalidation hints

Use existing committed notification outbox as bounded recipient change source, without another event table or domain socket side effects. Server assigns tenant/role/member rooms but emits only to the authenticated recipient socket after DB revalidation. Alternative tenant broadcasts risk technician data leakage; durable global replay would require a separate commit-ordered log. Consequence: latest 100 snapshots, per-connection sequence/dedup, mandatory REST resync on reconnect; no global ordering/replay guarantee. Mobile consumer belongs to 08-04.

## ADR-033 — Mobile resync and scheduled reminders

Use the existing Query cache and session single-flight refresh for Socket.IO; invalidate all tenant queries on reconnect/foreground, and affected topic families for hints. Active observers fetch REST; inactive entries remain stale. Sequence is scoped to one connection. Forms remain mounted through transport errors; mutations use networkMode=always/retry=false to avoid a hidden offline write queue. No persisted offline editing is promised. An alternative offline journal would require conflict resolution and is outside MVP.

Complete stage-08 producers in the existing notification worker: scan once per minute, enqueue within the Organization lock shared by stock writers, and let the existing outbox deliver. Deadline reminders cover nonterminal orders due within 24h (including overdue), once per order/expectedAt; owner/admin and assigned technician receive them. Low-stock uses available quantity (quantity minus reservations) <= minimumQuantity, owner/admin only, at most once per item/UTC day. Keys are persisted and safe across worker restarts/concurrent scans; no external send in producers. Alternative per-write reminders miss time-driven deadlines; reminders are generic and expose no stock/customer data in transport hints. This is a local MVP scan, not a distributed scheduling SLA.

## ADR-034 — Durable deletion intent after logical photo revocation

Audit AUD-001 reproduced S3 deletion followed by an aborted SQL transaction.
Attachment revoke locks the repair, rechecks ACL, and atomically records revokedAt,
customerVisible=false, audit and one tenant-bound AttachmentDeletion. DELETE retry
is idempotent. Local worker claims committed jobs via SKIP LOCKED, a 30s fenced
lease and at most five attempts. Idempotent S3 delete retries after crash safely.
DEAD requires operational investigation, never automatic restoration of access.
Delete-before-commit was rejected: SQL cannot undo S3. Job contains no credentials
or raw transport error. Already issued presigned URLs retain <=60s TTL until bytes
are removed. Upload orphans are a separate existing limitation. Rollout uses new
additive 202610240024_attachment_deletions; applied migrations remain immutable.

## ADR-035 — Recovery response independent of account lookup/SMTP

Audit AUD-002 showed known-email 503 versus unknown-email 202 on SMTP outage.
Both lookup and local delivery execute off-response in a bounded per-router
volatile queue (64 pending). 202 means accepted, never delivered. Unconfigured
transport/capacity return an account-independent 503. Delivery failure consumes the
reset and records a safe operator code. Graceful shutdown drains work before DB
close. A plaintext persistent reset-token outbox was rejected: only token hashes
belong in DB. Crash may lose queued work or leave an undelivered hash until 15m
expiry; callers can request again. This explicit local-MVP tradeoff is not durable
email delivery. Existing IP/email rate limits, expiry/reuse and session revocation
remain. SMTP transport waiting no longer controls known-account HTTP latency.

## ADR-036 — Bounded committed intake projection for sync

Audit AUD-004 showed unassigned intakes have no recipient notification, so a
connected owner's workspace missed creation. Existing RepairOrder rows supply the
missing committed signal: latest 100 REST-visible IDs, tenant for owner/admin,
assigned-member scope for technician. New IDs emit STATUS/repairs hints, separately
deduplicated from inbox IDs. No order/customer fields or capabilities are sent;
live auth is rechecked after both reads. Inbox/delivery semantics are unchanged.
Fake notifications and a second change-log table were rejected for this limited
intake fix. Cost: one extra indexed read per poll; broader dispatcher/polling
capacity is still AUD-006. Reconnect requires full REST resync, not CRUD replay.
## ADR-037 — изоляция AJV peer мобильных resolvers (accepted)

Причина: @hookform/resolvers 5.9.2 объявляет optional AJV ^8.12.0, но npm разрешал
его через root AJV 6.15.0, установленный для ESLint. `npm ls --all` завершался
ELSPROBLEMS, хотя используемый Zod adapter работал.

Решение: явный dev dependency `ajv: ^8.20.0` в apps/mobile и обновлённый npm lockfile.
Mobile resolver разрешает свою AJV 8, ESLint продолжает использовать AJV 6.
Zod остаётся единственным validation adapter приложения; AJV не импортируется в UI.
Добавление peer dependency не означает переход API/форм на JSON Schema.

Альтернативы: глобальный override на AJV 8 нарушает ESLint range; legacy-peer-deps
скрывает конфликт; смена resolver или собственный adapter расширяет поведенческий
риск. Эти варианты не применены. Последствия: четыре дополнительных lockfile
packages; нужна чистая установка, npm ls, RHF/Zod contracts, lint и Expo export.

## ADR-038 — scoped remediation Prisma config merge (accepted)

Причина: @prisma/config 6.19.3 закрепляет deepmerge-ts 7.1.5, уязвимый к stack
exhaustion на recursive graphs (GHSA-ggr8-5vv4-36mx). Upstream fix начинается с 8;
совместимого Prisma 6 release с исправленным dependency на дату проверки нет.

Решение: root npm override только для @prisma/config@6.19.3 → deepmerge-ts 8.0.2.
В lockfile обновлён один существующий package entry. Используется обычный safe
deepmerge; FastUnsafe variants не выбираются. Prisma CLI/client остаются 6.19.3.
Реальный потребитель использует deepmerge как c12 merger. Проектные configs —
обычные records/paths, Map-valued configs не используются. Breaking changes v8
(deep Map merge, type aliases и deepmergeInto mutation) учтены: этот consumer
не использует эти API/формы. При введении новых config shapes совместимость надо
проверить снова. Override привязан к точной версии родителя и требует пересмотра
при обновлении Prisma, а не бесконтрольного наследования.

Проверки: bounded child reproducer циклического merge, неизменность records/arrays,
реальный config loader и отказ invalid config, CLI validate с explicit config;
далее clean install/generate/migrations/cumulative tests. Альтернатива — Prisma 7
требует отдельной миграции client/adapter/config и не применяется ради audit count.
SDK 55 не понижается; непроверенные Zod 3→4 и CJS→ESM overrides не применяются.

## ADR-039 — Compact mobile navigation with retained request state

AUD-007/008: filters and unrelated forms displaced working data; auth content
started inside Android's status bar. Orders now keeps search/create/filter entry
above its scrollable list, with filters in a dismissible sheet. Repair detail
opens overview and selects existing business panels through one section menu.
More has separate account, inbox, scanner and settings entries. These are local
view states inside the existing five tabs, not new APIs or domain modules.

Visited panels stay mounted and become inaccessible while hidden. Unmounting
on each section change was rejected because it discards form drafts and original
payment/stock idempotency keys. Back from a repair with an unconfirmed request
returns to its panel and explains the required retry. Success/definitive failure
still belongs to the existing mutation. Role/tenant changes intentionally remount
the owning screen. This does not promise recovery of a draft after process death.
The scanner is the exception to retained panels: leaving it unmounts the camera;
tab blur closes preview and ignores a late permission result. Invisible panels
must not retain an active camera session.

Screen uses the existing Expo Router SafeAreaProvider; auth/bootstrap screens
consume all insets, tabs retain their own vertical layout. Root owns StatusBar.
Auth keyboard avoidance and scroll reset on form-mode change keep controls
reachable. No second provider or hard-coded status-bar padding is introduced.
Native regression fixtures use a fresh PostgreSQL test schema and a loopback proxy
that can discard a real committed payment response. Scope/evidence and remaining
device limitations are recorded in docs/audit/REMEDIATION_04.md.


## ADR-040 — Validated, separate mobile preferences record

AUD-009: locale/theme were memory-only and disappeared on cold start. Reuse the
installed Expo SecureStore adapter, with a separate ustadesk.preferences.v1 key
and version/locale/theme allowlist. AsyncStorage was not added for this tiny
record. Auth tokens remain in their original separate vault/controller. This is
a device-wide UI preference; logout/tenant switch do not reset language/theme.

The portable controller preserves the existing bound Zustand hook API, validates
ru/kk/en and system/light/dark, ignores unknown record fields and rejects future
versions. Root waits for hydration before mounting auth/session UI. Reads merge
only untouched fields so a late read cannot override an early user choice.
Writes run serially; an older completion cannot overwrite the latest selection
or its status. Read failure allows local defaults/changes but never overwrites
an unread record. Explicit retry reloads/merges first; write failure retains the
choice and exposes retry in Auth/Settings. No automatic deletion of corrupt data
or persistence of the entire store. Real file tests cover ordering/failure paths;
owned Android/Expo Go cold-start evidence is in docs/audit/REMEDIATION_05.md.


## ADR-041 — Exact shared money/date/document presentation and private author names

AUD-010: both clients use packages/shared/presentation for ru/kk/en document
labels and exact BigInt-based tiyn formatting. MoneyInput accepts KZT decimal
drafts (dot/comma, at most two decimals) while RHF/shared schemas and HTTP remain
integer tiyn. No floating-point multiplication, ledger change or data migration.
Invalid/unsafe values render a dash or fail validation rather than being rounded.

Display instants use explicit Asia/Almaty and the chosen locale; server ISO
contracts and UTC chart buckets remain unchanged. Date-only chart labels use UTC
to preserve their bucket day. Raw explicit ISO inputs remain marked as such; a
localized native date picker is a separate UI improvement. Document labels cover
all six supported types with localized language names and safe unknown fallbacks.

Authenticated journal/diagnostic/dashboard queries add nullable actorName through
a single batched tenant-scoped membership/name projection within the existing
read transaction. Existing actorId is retained for compatibility, but UI never
uses UUID as a display-name fallback. Names reflect the current member profile,
not a historical snapshot. Missing/foreign authors get a localized unknown label.
Public projections gain no member IDs, names or employee-list permissions. A broad
client employee lookup was rejected because it would widen access for technicians.


## ADR-042 — Tenant-scoped SQL lifetime financial aggregate

AUD-005: the financial endpoint loaded every order with nested estimates, payments,
refunds, discounts and reservation operations into Node before BigInt reduction.
The dense 1000-order local baseline returned about 3.16 MB/call and a p50 near
198 ms. Use one parameterized Prisma.sql/$queryRaw query inside the existing
RepeatableRead transaction. Each journal is independently tenant-scoped and
pre-aggregated per order, then joined to scoped orders; a direct join of raw
ledgers was rejected because it multiplies monetary sums. Latest estimate uses
DISTINCT ON with version DESC; the tenant/order/version index already exists.

PostgreSQL numeric SUM preserves unbounded aggregate precision; the result is one
row of integer-tiyn text, not numeric-to-JS Number or a bigint cast. Preserve
ADR-025 per-order debt/credit (no cross-customer offset), cancellation refunds,
delivered-only revenue, WIP/expensed consumption and historical saved part cost.
No schema change, ledger write, cache/staleness policy or public API change.
The old pure financialTotals export remains compatible for its callers/tests.

EXPLAIN on the dedicated synthetic DB returns one root row. The local dominant
tenant workload appropriately uses sequential scans/hash aggregates; existing
organization-leading indexes remain available. No speculative index migration.
SQL still scans the tenant lifetime history: this bounds Node transfer/memory,
not database work to constant time. Small/empty tenants have query/planning
overhead; benchmark latency is descriptive, not a production SLA. Stock
reconciliation and per-socket polling remain separate audit work. Measurements,
exact HTTP/DB differential/tenant/rollback/concurrency checks: REMEDIATION_07.md.


## ADR-043 — SQL stock reconciliation for the selected inventory page

The remaining AUD-005 path paginated items but included their complete movement/
reservation/CONSUME histories in Node. A single synthetic item with 1000 cycles
returned about 2 MB/call and p50 88 ms. Preserve the existing page order/offset,
query bounds and API types; select only six scalar item fields, then run one
parameterized SQL aggregate limited to those tenant-scoped IDs. Empty pages skip
the aggregate. Page/aggregate/count stay in one RepeatableRead transaction.

Sum movements, consumption and active reserves independently before joining.
CONSUME subtracts the reservation quantity per operation and adds its saved
negative value, matching previous semantics; RELEASE/RESERVE are excluded from
consumption and only status=RESERVED counts toward reserved quantity. Numeric
SUM/text results preserve exact large/signed ledgers; Node BigInt computes only
per-page differences. Missing ledger results fail rather than silently claiming
reconciliation. No balance update, history cleanup, cache, DDL or dependency.

A client-provided item/organization list was rejected: IDs originate solely in
the authorized server page, and each SQL journal plus reservation relation has
its own tenant predicate. Existing movement/item indexes support selected-page
reads. EXPLAIN shows one/five output rows on the measured fixtures; reservation
queries may still scan/filter broader histories in PostgreSQL. Node transfer is
bounded by page size, not all DB work or deep-offset pagination. An extra raw
aggregate has small overhead for an item with no history; measured history-heavy
reads improve substantially. Evidence/limitations: audit/REMEDIATION_08.md.

## ADR-044 — Explicit authorship attestation without rewriting runner receipts

An identity-only Git rewrite changes commit IDs, while completed task journals bind
original verified snapshots, transaction IDs and SHA receipts. Replacing those JSON
values would destroy provenance. Keep all original records byte-identical and add
a separate protected attestation: complete bijective old/new history map, exact raw
commit comparison (only approved identity and mapped parents may change), original
bundle and hashes of original state/gate evidence. Other developers remain intact.

Maintenance is local, lock-protected and never publishes or rewrites existing refs.
Explicit activation requires both local and actual remote branch tips to descend
the corrected anchor, with no mixed original ancestry. Preserve old objects in a
new archival ref; install immutable package before the atomic active pointer. Each
runner preflight/completion/push checks the active mode and evidence. Resolve only
bound old receipts in memory, retaining the ordinary remote ancestry requirement,
model sandbox, all mandatory gates and secret/history scans. Without activation
the original path is unchanged. Rollback mode requires both histories restored;
archive/package are retained and transitions are idempotent across interruptions.

Silent SHA substitution, regenerated success receipts and automatic force push were
rejected. This supports one explicitly reviewed rewrite, not chained migrations or
pending publications. It trusts protected local maintenance metadata like existing
runner controls; SHA-256 integrity is not a digital signature. Actual publication,
safe working-copy handover and GitHub Actions validation remain separate operations
requiring owner authorization. The prepared original-tree clone does not include
new maintenance code until that code is carried forward in the agreed handover.

## ADR-045 — bounded shared synchronization polling

AUD-006: separate socket timers repeat live session/member and event/intake SQL
even for idle connections. Local 5-second measurement on the same synthetic
principals: 5 connections used 250 queries, 129 used 6410. Replace these timers
with one non-overlapping dispatcher per HTTP server, sequential batches of at
most 128 distinct credentials. Duplicate tabs share reads; separate credentials
still have independent revocation. Each connection retains its own sequence and
bounded dedup snapshot. Without sockets there is no polling.

Reuse access JWT validation and batch minimal live Session/membership grants
before and after both data reads. Do not cache grants or relax signature, expiry,
subject, role, membership/organization checks. Fetch parameterized LATERAL windows
of 100 per recipient and 100 per tenant/assigned visibility, preserving ordering
and preventing a busy recipient from starving another. Read only committed
records and emit existing data-free hints. Fail closed on DB errors; shutdown
awaits in-flight reads. No schema/dependency/wire-contract change.

Per-socket auth caching was rejected because it extends revocation windows;
one global event LIMIT breaks per-recipient recovery. Redis/pubsub adds a new
operational dependency and was not needed for this local defect. Polling/CPU
remain per process; batches and slow queries add latency, so this is not an
instant-revocation SLA or production/multi-instance capacity certification.
Existing indexes serve the measured read plans; no speculative migration.
Evidence, behavioral/security races and limitations: audit/REMEDIATION_09.md.

## ADR-046 — set-based low-stock enqueue under the tenant lock

POT-002 stock scan reproduced N+1 work: 100 items/two administrators generated607
SQL queries; 1000/3000 items exceeded the default5s transaction limit (P2028),
rolling back all tenant notifications while holding the Organization lock.
Keep that lock and transaction, replace only LOW_STOCK fanout with parameterized
INSERT SELECT. Filter quantity-reservedQuantity <= minimumQuantity and active
OWNER/ADMINISTRATOR in SQL, explicitly join tenant-scoped items/members. Preserve
the existing JS UTC-day key, unique tenant/recipient/dedup conflict target and
DO NOTHING semantics. Database UUID/default fields produce new pending events;
duplicates never replace existing IDs, state, attempts or leases.

Removing the shared stock-writer lock would change consistency; extending the
timeout would keep the contention/N+1 cause. Neither was chosen. No migration,
new dependency, HTTP contract or external delivery. The helper requires the
caller's held Organization lock. Real stock-service races in both directions,
rollback, tenant/RBAC/daily dedup and query budget protect this requirement.
Existing indexes serve the measured SELECT plan. Bulk output/database work still
grows with fanout; tenant and deadline scans remain unchanged. This is a measured
stock-path fix, not a general bounded scheduler or production SLA. Evidence:
audit/REMEDIATION_11.md.

## ADR-047 — bounded deadline projections and bulk recipient enqueue

DEADLINE N+1 reproduced P2028 at1000 orders/three recipients, rolling back the
tenant transaction. At500 it used5506 SQL and materialized full repairs twice.
Keep the Organization lock and whole-tenant transaction; read id/expectedAt in
keyset pages100 with fixed now+24h cutoff, bulk INSERT SELECT per page. Preserve
active tenant OWNER/ADMINISTRATOR or assigned-member recipient policy, existing
conflict key and DO NOTHING behavior. Scalar JS ISO dedup keys are retained to
avoid formatting drift for milliseconds, offsets and early years.

SQL rejoins current tenant repair/active membership, requiring the selected
deadline unchanged and status still open. This avoids stale preselection after
concurrent maintenance writes; it is statement-snapshot consistency, not a
continuous row-lock guarantee. All pages roll back together. A transient id
cursor restarts each minute, not a new durable queue checkpoint.

Raising timeout, dropping the tenant lock, one huge VALUES payload and SQL ISO
reformatting were rejected. No schema/endpoint/dependency change; domain status/
assignment/approval producers keep their existing outbox helper. Existing plans
can scan more DB rows than page output; no general O(pageSize) DB/latency claim.
Local cases, key parity, rollback and limits: audit/REMEDIATION_12.md.

## ADR-048 — paged tenant traversal with independent failure reporting

A real NotificationEvent CHECK fault in the first organization prevented healthy
later tenants from enqueuing. Worker shutdown during a page read or transaction
still scanned all previously loaded tenants. Read only Organization.id in ordered
keyset pages100, and check worker stop before each next tenant. Keep the existing
whole-tenant lock/transaction and fixed scan instant. Finish an in-flight tenant
normally; start no next tenant/claim after stop.

Catch transaction failures per tenant and continue traversal, retaining/rethrowing
only the first error at the end. The worker keeps fixed-code safe logging; a
partially successful scan is never reported as successful. Page-read failure
still aborts immediately. The next scan restarts from the beginning, relying on
existing event dedup/lease preservation, without a new durable cursor/state.

Fail-fast across all tenants was rejected because it starves healthy organizations;
swallowing errors hides failures. Parallel tenant transactions or a new persisted
scheduler would expand concurrency/recovery scope and were not needed for this
reproducer. No schema/dependency/HTTP contract change or timeout increase.

On1000 synthetic tenants the largest organization result fell1000→100 IDs, with
ten extra page queries; total per-tenant DB work remains. Newly inserted IDs before
the cursor wait for the next scan. A long lock/large tenant still delays the full
scan and inbox turn; this is not a latency/heap bound or production capacity claim.
Rollback/retry, stop races, measurements: audit/REMEDIATION_13.md.

## ADR-049 — interleave bounded delivery outside tenant transactions

Waiting for the entire scheduled traversal delayed an existing100-event backlog
behind1000 empty tenants: first committed receipt2566.77ms. A real last-tenant
barrier also kept ready inbox/loopback email at0 until the scan finished.
Use an internal betweenTenants hook after each completed/rolled-back tenant
transaction. Worker drains at most one inbox and one channel per hook, immediately
eligible at the next boundary after progress and throttled250ms after idle/error.
Final adaptive queue draining remains. Delivery errors log the fixed safe code
and do not abort tenant scheduling; tenant errors retain honest scan rejection.

Keep one sequential promise chain and existing stop checks, leases, transaction
boundaries and channel adapters. No external I/O under the Organization lock;
an independent NOWAIT lock test proves it during an interleaved inbox transaction.
Queue claim/receipt/backoff SQL and public HTTP/Socket schemas stay unchanged.

A second concurrent scheduling loop would require additional startup/shutdown and
connection arbitration. Per-tenant unconditional idle polling adds avoidable SQL.
Both were rejected for this defect. The new hook is internal, not an HTTP option
or persisted runner state. Direct full-scan callers without a hook keep their
existing semantics. At1000 tenants first receipt42.62ms; whole scan lasts longer
because it includes delivery work. One long tenant/page read/SMTP still blocks
the next boundary. This is not independent scheduling or a production latency SLA.
Evidence and actual gates: audit/REMEDIATION_14.md.

## ADR-050 — upstream Router security fix with the supported SDK matrix

The legacy Expo Router55 → query-string7 → decode-uri-component0.2 chain has
an exponential malformed-URI decoder. A real6146-byte synthetic query exceeded
a bounded2s child process. Direct decoder0.5 override was already shown to break
the CommonJS consumer. Published SDK56/57 still use query-string7; Router58 removes
that chain and uses URL/URLSearchParams/safe decode functions instead.

Upgrade55→56→57→58 sequentially, matching each Expo bundledNativeModules matrix
and checking versions/export at every step. Final Expo58.0.19/Router58.0.26/
RN0.88.0 require React19.3.0. Pin portal React/DOM and declare the root tests'
actual React/DOM dependencies at19.3.0. This removes the19.3.1 peer copy reported
by Doctor without a global React override. A real root renderer/mobile hooks
SSR test guards compatibility; application JavaScript/JSX/API contracts stay.

Do not vendor a decoder, invent a patched version, add scanner exceptions or force
an ESM decoder into a CJS caller. A temporary isolated file-adapter experiment was
not adopted; there is no shim in the product. Keeping the vulnerable old graph
would preserve the defect. The official SDK upgrade has greater native scope, so
require matching Expo Go58 and actual native regression evidence, not only audit.

New native links suite cold-opens valid/malformed queries and verifies anonymous,
responsive UI and locale changes. Keep the existing payment retry/role/layout/
preferences checks. For macOS Node24 local testing, scope
NODE_OPTIONS=--dns-result-order=ipv4first to Metro --localhost so its listener is
127.0.0.1 rather than IPv6-only ::1. A diagnostic IPv4 proxy reproduced the
transport difference and is removed before verified runs; no LAN listener is used.

SDK58 minimum iOS is16.4 and Android native compile SDK37/target36; app supports
Android7+. Standalone builds/iOS/device/production remain separately unverified.
The full audit still has5 High records for forge/Zod and their Expo CLI parents;
no acceptance of those risks. The earlier single PostgreSQL SIGSEGV is unresolved:
8 additive migration probes passed with no new crash log, and no core was available.
Evidence, failed attempts and actual gates: audit/REMEDIATION_15.md.

## ADR-051 — verify the real optional schema consumer before a Zod major override

Keep the installed Expo CLI58.1.15 Zod3 requirement until its complete consumer
chain supports a patched API. A scoped Zod4.6.7 candidate passed actual DevTools
descriptor/input/output/executor tests, full app tests, Doctor and exports. But
the real optional @expo/mcp-tunnel0.2.3/0.2.4 converter removes the entire nested
command schema: it wraps it in Zod3 and uses zod-to-json-schema. An isolated
registerTool call reproduces this without opening a socket. The transport stub
used by one unit test cannot establish serialization compatibility.

Reject the override and restore manifests/lockfile exactly. Do not ship a known
regression to reduce an audit count, retain vulnerable v3 under a v4 package
label, patch vendor sources or add a scanner exception. The alternative of a
complete upstream CLI/MCP migration is not currently provided by these versions.
No MCP package is added to the application, and no external tunnel is enabled.

Keep five real CLI behavioral tests and a separate manual offline compatibility
gate requiring an installed MCP package inside the repository. Future candidates
must preserve the command enum, parameter types/required fields and strictness
after real serialization, in addition to unit/build/audit checks. The official
v4 patch applies to constrained collections; it does not bound every unbounded
schema or patch legacy v3. Evidence: audit/REMEDIATION_16.md. This is a verified
compatibility decision and test improvement, not a claim that AUD-011 is closed.

## ADR-052 — reauthorize queued financial writes inside their transaction

POT-001 is confirmed for payment/refund/discount writes: a valid administrator
request can wait behind the owner's Organization lock and commit a new ledger
row after the owner has downgraded/deactivated that membership. Logout while
waiting on either Organization or Repair also previously allowed201 and an audit
row. Admission-only authentication is stale across these waits.

Keep the existing lock order, append-only ledger, actor-bound idempotency and
atomic audit. Reuse createAuthService bound to the actual interactive transaction:
recheck current session/JWT, active membership, role and original tenant/actor
after Organization lock, before private refund lookup; recheck after Repair lock,
before receipt replay or insertion. This gives403 for a committed downgrade and401
for revoked/inactive sessions. Do not cache grants, trust role claims or use the
root connection for a read that belongs to an enclosing transaction.

Re-reading alone is insufficient under RepeatableRead: the same real HTTP race
still writes201 when its connection defaults to snapshot isolation. Root writes
therefore explicitly request ReadCommitted. Existing internal transaction
composition is supported only at ReadCommitted; fail before any lock or write
for RepeatableRead/Serializable, rather than silently authorizing from the old
snapshot. The rollback/composition regression at ReadCommitted remains passing.
These are per-transaction choices; no server/global database settings change.

The final live authorization check is the admission point for the locked write.
Role mutations use Organization serialization; session revocation does not take
that lock, so a revoke after the final check does not cancel an already-authorized
short transaction. No guarantee of asynchronous cancellation is introduced. Reads
and other mutation modules retain their existing contracts and require separate
review; do not infer a global concurrency proof from this change.

The alternative of a check only after Organization misses logout during Repair
lock wait; a check only after Repair allows a stale refund permission to reach
private lookup first. Both cases have real HTTP/independent PostgreSQL regression
tests, including observed blocking PIDs, ledger/audit checks and authorized replay.
No schema/migration, external charge or transport/UI contract change is needed.
Details and validation: audit/REMEDIATION_17.md.

## ADR-053 — serialize stock/catalog/intake writes with current administrator access

POT-001 also reproduces for inventory item/supplier creation, stock receipt/
adjustment and repair intake. Admission-only auth becomes stale behind the owner's
Organization lock. Even the old catalog insert without an explicit lock waits on
its Organization foreign-key check and can commit after role/session revocation.

Keep the existing inventory/stock/repairs owning modules and admission checks.
Catalog/supplier creation now joins the same Organization serialization used by
stock, intake and owner mutations. After acquiring the lock, reauthenticate through
the interactive transaction, enforce OWNER/ADMINISTRATOR and verify the original
tenant/actor before private lookup, idempotent replay, counter or write. Reuse the
existing inventoryAccess and repair scope helpers with an optional expected scope;
do not add a parallel authorization service. Root writes explicitly use ReadCommitted
so a snapshot connection default cannot retain pre-wait grants.

Downgrade committed before this admission point returns403, inactive/revoked session
returns401, with no business-state effects. A later session revoke does not cancel
an admitted transaction; role mutations serialize on the same Organization row.
The extra catalog lock deliberately orders metadata writes with permission changes;
keeping admission-only auth or relying on the FK wait does not provide that policy.

Ledger arithmetic, append-only corrections, tenant keys, UTC numbering, atomic
intake/history/audit and schemas are preserved. All staff can still read the catalog;
reservation/assigned-technician and journal mutations are separate review targets,
not implicitly restricted to administrator roles by this change. Twenty-five actual
HTTP/independent PostgreSQL tests cover invalid and valid grants, FK/explicit waits,
replay, missing references and snapshot defaults. Details: audit/REMEDIATION_18.md.

## ADR-054 — reservation auth must use the held transaction and current assignment

Reservation mutate already rechecked auth after Repair lock, but used the root
Prisma client while holding an interactive transaction. With connection_limit1,
the auth read waits for the held connection, the transaction expires and the next
findFirst raises P2028/HTTP500. A real assigned-technician request cannot finish.
Using a larger default pool hides the dependency and does not fix exhaustion.

Bind live authentication to the transaction for scope and both post-lock checks.
Pin the original tenant/actor after Organization lock before private reservation
lookup, then check current session/membership and assigned order after Repair lock,
before replay/write. Retain OWNER/ADMINISTRATOR or assigned TECHNICIAN policy;
a former administrator who is still the assigned technician must remain allowed.

Root writes explicitly use ReadCommitted. In the former snapshot default, waiting
for an assignment update raises P2010/SQL40001 at FOR UPDATE and returns500 with
rollback; the tests did not prove an unauthorized commit. The chosen isolation
reads the committed assignment and returns domain404 without stock effects, even
for receipt replay. Do not map a hidden SQL failure to404 or suppress error codes:
the regression also asserts no underlying database query errors.

Keep Organization→Repair order, exact carrying values, balances, immutable
operations/audit and idempotency. Current grants are the admission point; a session
revoke after the final check does not cancel an already-admitted transaction.
No schema, pool size, timeout, limiter or global database setting change. Journal
mutations using their own lock helper are a separate follow-up. Twenty real HTTP/
independent PostgreSQL regressions and actual error codes: audit/REMEDIATION_19.md.

## ADR-055 — repair journal guards belong to their transaction

The shared locked helper for transition/addWork/assign runs journalScope inside
an interactive transaction, but authentication formerly queried the root client.
With connection_limit1 it waits on its own held connection; the later findFirst
raises P2028/HTTP500. Even foreign-order requests take this failure path instead
of a scoped404. A larger pool hides the dependency rather than removing it.

Use createAuthService bound to the transaction for both scope reads, keeping the
normal root authenticator for standalone reads. After Repair lock wait, require
the original tenant/actor but read the current role, assignment and status. Do
not pin the old role: permitted assigned-technician work/transitions must remain
valid after administrator downgrade, while reassignment/cancellation remain denied.
Keep the existing workflow and callback checks, not a parallel authorization path.

Root locked transactions explicitly use ReadCommitted. A snapshot default formerly
raised P2010/SQL40001 when assignment/status changed during the row-lock wait,
returning500 with rollback. No unauthorized commit was established in those cases.
Read the committed row and enforce domain404 or409/STATUS_CONFLICT instead; no
SQL error is swallowed or converted to a successful mutation. Tests also require
the underlying database-error list to stay empty. Root pool size/timeouts and
global DB settings are unchanged.

Final current authorization admits the short locked transaction. Logout/inactive
before that check denies401; a later revoke does not cancel admitted work. Keep
history/work/audit atomicity, status edges/expectedStatus/reason rules, assignment
audit, public projections and OWNER-only audit reads. No schema or wire fields
change. Other module lock helpers need separate review. Evidence and22 real HTTP/
independent PostgreSQL regressions: audit/REMEDIATION_20.md.

## ADR-056 — revalidate organization session proof after the serializing lock

ownerMutation re-read active OWNER membership after Organization lock but reused
session proof from before the wait. Logout, source-organization switch or persisted
session expiry could therefore still authorize settings/member/invitation effects,
including revoking another employee's sessions and sending local invitation mail.
Accept similarly reused an existing recipient's identity after the destination
lock and could consume the token/create membership with a revoked session.

Reuse scoped with an explicit transaction-bound authenticator and expected source
user/member/tenant. Owner mutations enforce current OWNER after the lock, before
operation/email work. Authenticated accept validates its original source context
and matching recipient email before token consumption. Do not require membership
in the destination: the invitation is granting it. Anonymous new-account accept
keeps token/name/password proof and duplicate-email protection.

Both root transaction paths explicitly choose ReadCommitted. A second read under
snapshot isolation can otherwise preserve the old session state; merely rebinding
auth does not establish freshness. Keep conditional invitation expiry/creator
policy, one-use update and membership creation in the same transaction. Existing
OWNER protection, role policies, SMTP-unconfigured/error handling and schemas stay.
No pool-size, timeout, limiter, database/global settings or migration changes.

Final current proof is the admission point; a later revoke does not cancel an
admitted short transaction. Thirty-one real HTTP/PostgreSQL/Mailpit regressions
include no-effect denial, source/destination distinction, one-connection valid
flows and anonymous onboarding. Baseline also observed one snapshot settings
serialization rollback rather than a commit; do not label every failure as a
successful unauthorized write. Actual evidence: audit/REMEDIATION_21.md.

## ADR-057 — admit CRM mutations with live transaction auth and preserve device history

Customer/device writes authenticated before waiting for Organization. A role downgrade,
logout or membership deactivation could commit during that wait, leaving a stale grant
for create/update/archive and archive replay. Reuse each private scope helper with a
transaction-bound authenticator and pinned original user/member/tenant after the lock,
before private lookups or effects. Keep OWNER/ADMINISTRATOR policy and explicit
ReadCommitted for both root transactions, including snapshot-default connections.
Lists retain their RepeatableRead snapshots; response projections remain unchanged.

A separate reachable failure was device customer reassignment after repair intake:
the existing composite RepairOrder→Device FK rejected UPDATE with P2003/HTTP500.
Reject that change as409 DEVICE_HAS_REPAIRS when any linked RepairOrder exists.
Use the same Organization lock as intake to serialize both orders of the race.
Metadata corrections with unchanged customer and pre-history reassignment remain
valid. Do not rewrite repair customer links, remove the FK or migrate historical data.
An explicit domain check gives a useful conflict while the FK remains a final guard.

Alternative: cached pre-lock identity or snapshot reauthentication cannot establish
fresh authority. Running the second check on the root client can also exhaust a
one-connection pool. Transaction auth avoids that dependency. A revoke after the
final admission point does not cancel a transaction already admitted. No schema,
JWT, role, timeout, limiter or global DB changes. Forty-one real HTTP/PostgreSQL
regressions prove blocked waits, unchanged persisted state, replay policy, pool1,
snapshot defaults and both intake/transfer schedules. Evidence: audit/REMEDIATION_22.md.

## ADR-058 — transaction auth and fresh admission for diagnosis, estimates and approval

Diagnostics/estimates/approvals opened an interactive transaction, but authenticated
using a service bound to the root Prisma client. A pool with one connection expired
the transaction waiting for its own auth query (P2028/HTTP500), including history
and foreign requests. Bind auth to the supplied transaction for all private access.
Pin initial user/member/tenant across lock waits; preserve assigned TECHNICIAN
policy for diagnostics/estimates and admin-only issue/revoke. Approval revoke now
reauthenticates after the Repair lock, before ALREADY_DECIDED, archive receipt or
mutation/audit. Previously queued logout, deactivation or downgrade could still
revoke a challenge; an already revoked challenge could be returned after logout.

All five root writes (diagnostic, estimate, issue, revoke, explicit customer decision)
choose ReadCommitted. Snapshot-default lock waits otherwise either fail SQL40001
on a changed Repair row or read a stale CustomerApproval and fail P2034 updating
it. Current scoped404, status/decision409 or exact retry receipt should determine
the outcome. Read histories and public view retain RepeatableRead; public proof
remains the separate capability, not an employee session or mere viewing.

Keep existing locks: create/issue Organization→Repair, revoke/decide Repair only.
No new locks, database/global defaults, larger pool, longer timeout or blind
serialization retry. Audit/outbox/idempotency/version/expiry and BigInt totals
remain in their original owning transactions. A final admission is a point in
time: later revocation does not cancel an admitted transaction. Forty-one real
HTTP/PostgreSQL cases cover pool1, foreign/assigned scope, live revocation, snapshot
status/assignment and both decision/revoke schedules. Evidence: audit/REMEDIATION_23.md.

## ADR-059 — authorize file release and persistence after storage/database waits

Attachment upload/revoke authenticated through the root client from interactive
transactions, requiring a second connection (P2028 with pool1) and inheriting
stale snapshot defaults (SQL40001 on assignment changes). Bind scope auth to its
DB client, pin original membership/tenant, scope Repair locks to that tenant and
explicitly use ReadCommitted for writes. Preserve assigned TECHNICIAN policy,
upload compensation and durable deletion jobs; no migration/storage replacement.

Document persistence checked admin only before the Organization wait; logout,
deactivation or downgrade could commit before document insertion. Reauthenticate
inside capture and after capture before receipt/render. Final persistence uses
transaction auth before/after Organization lock and ReadCommitted. Source capture
stays RepeatableRead and immutable; rendering/S3 stay outside SQL. Compensate only
the rejected/losing candidate, preserving saved snapshots/files.

Signing/setup and S3 reads can wait after initial ACL. Recheck photo session,
assignment, tenant and non-revoked attachment after signing before URL release.
For PDFs, after GET/digest check use a ReadCommitted audit transaction with pinned
admin checks before/after audit insert. Its implicit FK wait can outlive access;
denial must roll back audit and release no bytes. An extra root check before
audit alone leaves this gap. No transaction spans S3 or rendering.

Alternative larger pools/timeouts or pre-storage auth alone leave the race. No
new explicit locks/global DB settings, blind retries or capability TTL bypass.
Authorization remains an admission point: already released photo URLs retain
original <=60s TTL until physical deletion; later revoke cannot retract an admitted
response. Thirty-eight real HTTP/PG/S3 cases use a loopback forwarding proxy to
delay real signed responses without mocking storage. Audit/REMEDIATION_24.md.

## ADR-060 — fresh publication authority and public capability admission

Tracking issue/revoke and portal file visibility used a pre-transaction admin
grant. Their writes or audit FK checks could wait on Repair while logout,
deactivation or downgrade committed. Serialize these three paths on the scoped
Repair row, using transaction-bound auth before/after the wait and pinned initial
membership/tenant. Explicit ReadCommitted prevents stale snapshot admission and
does not require a second connection. The fresh check precedes private lookups,
losing revoke receipts and all effects. Existing token randomness/hash-at-rest,
TTL limits, repeat policies, projections and atomic audit stay unchanged.

Portal files read S3 after checking capability/visibility only once. Revalidate
after GET using one fresh token query with a relational file filter: same token
ID/hash/scope/order/tenant, live expiry/revocation, opt-in and non-revoked photo.
This avoids a gap between separate final capability and visibility queries. Check
PDF SHA-256 after this admission so revoked/private requests get404 rather than
an integrity error; authorized corrupt PDFs still fail503. Do not hold a database
transaction across storage. Already admitted bytes cannot be retracted.

Portal summary/details recheck capability after assembling data. Both capability
helper and basic tracking lookup compare returned expiry to the current clock
after the database await, not just a timestamp bound before it. Public reads
remain read-only and cannot authorize a customer decision. Alternative pre-wait
grants or a larger pool do not solve the race; longer TTLs or limiter changes
would weaken policy. No migrations, new endpoints, global DB settings or external
delivery. Forty-six real HTTP/PostgreSQL/S3 regressions and delayed-response
proofs are described in audit/REMEDIATION_25.md.

## ADR-061 — Goal Mode replaces the development queue

The owner explicitly replaces the self-hosted Codex CLI loop with built-in Goal
Mode. Product direction is the complete imported Master Report, verified against
the supplied Markdown. Direct instructions and confirmed current contracts take
precedence over research hypotheses and its obsolete A.0 runner prohibitions.
Keep39 CX IDs/dependencies/acceptance in docs/product/TASK_STATUS.md; never append
them to the old36-task manifest or equate registry creation with VERIFIED.

Retire execution/retry/queue/publication orchestration after dependency audit.
Compose/CI use its local storage source and service config; useful probes, SQL/
secret checks and project Skills must be separated before files are removed.
Private source/state archive2113 files and verified Git bundle preserve recovery;
11G raw local evidence remains untouched during this step. No archives/credentials
in Git, no history rewrite, no volume removal. Retirement is IN_PROGRESS, not yet
claimed finished. Ordinary verified commits/push in the fixed development branch
are explicitly authorized; final remote SHA confirmation and safety gates remain.


## ADR-062 — preserve deterministic checks without autonomous publication

Dependency audit found that SQL/report gates, HTTP probe, secret/PII/lockfile
validation and Docker readiness imported Pipeline helpers. Keeping the whole
runner under a new entry point would preserve an unwanted second task/publication
controller. Instead extract independent modules into scripts/quality and explicit
service commands into scripts/dev. They have no model invocation, queue, retry of
development, commit/push or publication transaction API. Service build alone keeps
its bounded transient-network retries; SQL/full history/secret checks stay fail-closed.

Compose lives in infrastructure, including unchanged pinned MinIO source/license
and dockerignore. Keep the old project-name formula and all volume keys/passwords
so the same checkout reuses existing data. CI/restore/native/performance callers
use .local paths. ESLint excludes that private cache/archive, while regression
proves actual app sources remain linted. Test schema/restore isolation stays intact.

All old source/208 tests and controls are preserved in the verified2113-file
private archive and Git history. The full private .codex-progress tree was moved
atomically to .local/archive/legacy-runner/.codex-progress, preserving bytes and
nested relative paths;2034 original records rehashed. Root locks/queues/transactions
are retired, not rewritten into new successful receipts. Archive documentation
maps original evidence paths. Useful behavioral tests are ported; obsolete queue/
CLI/publication/history rewrite tests are historical, not falsely counted as active.
All743 pre-existing app cases/36 task/9 stage suites remain; static baseline guards
retain JS-only/private workspaces/OpenAPI/SQL/test/report minimum requirements.

Optional Expo MCP converter check needs an explicitly installed local fixture;
its offline scenario is preserved and may be included via --mcp-package. It never
starts/connects a tunnel and does not become an application dependency. Generic
quality checks do not silently install optional providers. Skill instructions now
follow CX/Goal docs; all eight instruction-only resources/references remain.


## ADR-063 — configured private S3 and authenticated SMTP (CX-01)

The same adapter interfaces and REST/RBAC/capability contracts remain. A small
integration-config.js owns validated ENV shared by config/storage/recovery/notification
mail; duplicating SMTP/TLS rules across both mailers would diverge. startServer(env)
passes explicit adapters into routes/workers/invitations so custom configuration
cannot silently fall back to ambient process.env. Factory defaults remain compatible.

S3 has an internal I/O client and an optional separate public-origin signer with
identical bucket/region/credentials, SDK signing and60s TTL. Remote production uses
HTTPS; dev/test requires explicit opt-in. Production never creates a missing bucket.
The Master suggestion to infer privacy from no public object ACL is insufficient:
[AWS documents separate bucket-policy and ACL public grants](https://docs.aws.amazon.com/AmazonS3/latest/userguide/granting-public-access.html).
Instead remote production default skips policy query only when all four provider
Block Public Access flags are verified. The explicit compatible strict mode requires
no bucket policy and owner-only bucket ACL. Local strict policy behavior stays.
Unsupported/forbidden/ambiguous privacy API fails closed, never a fictitious private
bucket. Provider IAM/Object Ownership/configuration still need an external audit.

Remote SMTP is opt-in, requires complete auth/from, verified implicit TLS or required
STARTTLS per [Nodemailer](https://nodemailer.com/smtp); no plaintext fallback. Notification
email additionally respects NOTIFICATIONS_EXTERNAL_ENABLED=true for remote hosts;
recovery/invitations share SMTP opt-in. Local Mailpit defaults and safe unavailable
codes/worker transactions remain. No real external connections/delivery/deployment
are performed to verify these adapters; only local services and isolated I/O mocks.
Details/defaults/limitations: docs/integrations.md. No new dependencies or migrations.


## ADR-064 — database clock owns immediate notification availability

The real interleaved delivery regression exposed a default-source mismatch:
Prisma @default(now()) supplies client/engine time, claims use PostgreSQL NOW().
Delayed real transactions reproduced119ms/109ms default divergence. Keep claim
SQL and retry semantics unchanged; make Event/Delivery.availableAt explicitly
DB-generated CURRENT_TIMESTAMP. An offline schema-to-schema diff produced the
new additive migration025 with two SET DEFAULT statements, no data updates.

Alternative: enqueue based on application Date or tolerate future timestamps in
claim SQL. Rejected: that preserves cross-clock ambiguity or consumes intentional
future retries early. No polling sleep or modified existing acceptance assertions.
Existing rows/explicit retry times and original SQL history stay intact. Tests and
separate PostgreSQL SIGSEGV limitation: docs/audit/REMEDIATION_26.md.


## ADR-065 — local proof of a separate container deployment boundary (CX-02)

Use existing workspace/server/portal contracts, not a second API. Repository-root
Docker context is whitelist-only; pinned multiarch Node24/Caddy images are shared
by arm64/amd64 builds. Prisma CLI is a separate one-shot migrate target; runtime
uses npm ci --omit=dev --omit=peer plus the matching generated client, non-root and
read-only. The locked mixed devOptional edge retains Prisma despite omit flags; the build
therefore excludes only node_modules/prisma and its bin link before runtime COPY.
The lockfile and client/query engine are unchanged; real container checks enforce
CLI absence and working native modules/HTTP/DB.
Portal Caddy on8080 removes its inherited low-port file capability so cap_drop ALL
and no-new-privileges remain enforced. Gateway owns TLS, only published ports,
unchanged /api and /socket.io paths; no access logs of capability URLs.

The production configuration uses automatic ACME only after operator authorization;
local proof overrides it with internal CA/loopback/random port and a fresh project.
No trust-store installation, public DNS, cloud messages or shared dev volume changes.
An authenticated CMS AES-256-GCM/RSA-OAEP encrypted dump is preferable to custom
cryptographic framing or unauthenticated openssl enc. Dump streams to encryption,
atomic publication never overwrites; decrypt authentication precedes new-DB restore.
Existing restore-drill keeps its default behavior and test-only source guard.

Alternatives: reuse dev volumes or certify deployment from compose config alone.
Rejected: config does not prove native modules, migrations, UID/capabilities, TLS,
proxy paths or real login; reuse risks existing data. Real KZ host/provider, remote
backup/object copy, daily schedule and monitoring alerts remain BLOCKED pending
owner authorization. Local checks are evidence of preparation, not production QA.
Sources: [Docker multi-stage](https://docs.docker.com/build/building/multi-stage/),
[Caddy TLS](https://caddyserver.com/docs/caddyfile/directives/tls),
[OpenSSL CMS AEAD](https://docs.openssl.org/3.5/man1/openssl-cms/).


## ADR-066 — transactional one-time customer link and explicit replacement (CX-04)

Trusted PORTAL_ORIGIN owns absolute URLs; never infer the origin from request
headers. Production requires HTTPS, local default stays a configurable portal.
Intake creates the hash-at-rest capability in its existing Organization lock/tx;
REPAIR_CREATED records only trackingId. An identical request replays the order
without another token. Recovering plaintext or persisting it to replay a lost
response is rejected: staff explicitly rotates when it is no longer in memory.

Rotation reuses existing Repair lock + post-lock pinned tenant/member auth and
ReadCommitted. Revoke/insert/audit are one transaction, settings-bound1..30d.
Additive migration026 supplies default/CHECK. Parent/row/counter/history rollback
on token failure is proven against real PostgreSQL, not a mocked transaction.

Mobile owns only the URL in card state; mutation returns no raw-capability data to
cache. Closing/tenant switch/role loss drops that state. Explicit replacement
warns about previous links; opening a card never silently revokes customer access.
Ref guard, retry false and networkMode always avoid duplicate/delayed offline
rotation. Existing server financial/idempotency/auth invariants are unchanged.
Share/Copy is local user action/composer, never a server delivery receipt; text
allowlist excludes internal fields. SDK58 clipboard uses sensitive/local-only flags.
Native-query declarations do not introduce incoming intents. Details/evidence and
remaining native/full gates: docs/customer-links.md. No real external sends.


## ADR-067 — tenant-scoped глобальный поиск (CX-07, локально IN_PROGRESS)

Для поиска по связанным CRM полям выбран owning modules/search и параметризованные
UNION candidate queries, затем scoped projection/order/limit. Одиночный OR поверх
всех joined tables плохо даёт независимые selective index paths; подтверждение
выбранной формы — реальный EXPLAIN того же query factory на10000 orders.
Новые5 GIN indexes — additive migration027. Телефон и номер пересекаются в4–6
цифрах: проверяются обе интерпретации, IMEI15digit имеет отдельную ветку.
normalizePhone перенесён без изменения поведения в shared/phone.js и используется
обоими callers, прежний public export сохранён. TECHNICIAN CRM-доступ не расширен;
assigned repairs возвращают phone mask прямо из SQL. Full/native acceptance pending.
Mobile использует прежний Query/kit/Orders detail и CRM history; новый input
обрывает старый запрос, cache scope включает role/member/tenant. Staff QR locator
только admin, дополнительный repairOrderId не превращает QR в capability.
Альтернатива публичного tracking QR для staff отклонена: другая trust boundary.
Подробности, тесты и ограничения — global-search.md; это не VERIFIED claim.


ADR-067 verification addition: Android Back probe showed Home navigation from the
state-based search screen. Reuse ui/sections.jsx useBackAction for the owning
search mode; it scopes the listener to the focused tab and keeps the latest
callback without recreating navigation. Native4/component10 prove IME/close/repair
return and inactive-tab isolation. No auth/Router/API/SQL changes for this fix.

## ADR-068 — trusted absolute approval URL и общий ShareLink (CX-05)

Причина: относительный URL нельзя отправить клиенту, а mobile показывал недоступный
identity-verification toggle. Принято: передавать существующий validated PORTAL_ORIGIN
из createApp в approval service, одинаково собирать issue/retry URL с fragment token,
переиспользовать ShareLink с approval-specific safe message. Альтернатива — собирать
origin из запроса/на клиенте — отвергнута из-за spoofing и расхождения конфигурации.
Последствия: URL теперь absolute; HTTP paths/token/TTL/idempotency/RBAC не меняются,
identity-verification=true остаётся fail-closed. Нет external send/legal signature claim.

## ADR-069 — политики переходов и отдельная устная аттестация (CX-11)

Причина: transition проверял workflow/role/reservations, но не согласие и долг.
Defaults PD-010: always при наличии сметы, ownerOnly+reason для долга, QC=true.
OrganizationSettings.policies JSONB default{} расширяется additive028; GET разрешает
пропущенные поля, PATCH сливает только переданные keys внутри ownerMutation.
Переход берёт Organization→Repair и повторно аутентифицирует live actor/tenant;
сметы, деньги и owner settings используют тот же Organization lock. READ COMMITTED
нужен после ожидания; get делает RepeatableRead preview approvalRequirement/blockedBy.
Расчёт баланса экспортирован из payments без изменения integer-tiyn арифметики.

Устная отметка — отдельный ManualApproval с actor/version/comment/DB time и tenant
composite FK, не CustomerApproval.decision: альтернатива смешивала бы аттестацию
сотрудника с реальным действием клиента по capability. POST manual только OWNER/ADMINISTRATOR;
GET history также assigned technician; публичный portal ничего о ней не раскрывает.
Повтор оригинального actor/key/payload возвращает прежнюю запись без нового audit.

PD-011 разрешает НОВУЮ устную отметку после REJECT/CLARIFICATION. Additive029
связывает customerDecisionId с конкретными order/tenant/version через composite FK.
API требует актуальный decision ID и comment; клиент не выбирает actor/tenant.
Старый replay не меняет causal link; более позднее решение клиента требует нового
подтверждения. Это причинная ссылка, а не сравнение JS/DB часов. CustomerApproval
история не переписывается. Applied028 после первого deploy в test schema не менялась.

Существующие проверки адаптированы осознанно: financial report fixture передаёт
явную OWNER reason при выдаче с долгом. В journal races membership PATCH теперь
ставится перед transition на общей Organization очереди: прежняя попытка завершить
owner PATCH, пока transition держит Organization и ждёт test barrier Repair, была
неосуществима. Реальные HTTP/DB authorization/state assertions сохранены; отдельный
maintenance race проверяет fresh role также после Repair wait.

technicianCanEstimate исполняется после lock/re-auth в estimates. Остальные JSON
поля — валидируемая конфигурация будущих owning flows (diagnostic/warranty/storage/
inventory UI), без автоматических fees/ledger effects. Compatibility defaults
free diagnostic metadata, warranty/storage30, inventory=true сохраняют baseline.
UI использует scoped preview, отличает staff verbal от customer-link решения,
исключает blocked choices и проверяет required reason до HTTP. Server повторяет
все проверки; preview никогда не является разрешением следующего запроса.

Rollout CX-11: apply additive028/029 with migrate deploy before the API reads
policies/manual records; no reset/shadow/baseline operation. Applied migration
bytes remain immutable. EstimateWorkflow reuses existing exact money/date
presentation helpers (ADR-041); wire values and ledger arithmetic are unchanged.
