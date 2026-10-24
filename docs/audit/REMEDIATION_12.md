# UstaDesk — пакетное планирование DEADLINE

Дата: 2026-10-24. Продолжение POT-002, baseline472d8e0. LOW_STOCK fix из
REMEDIATION_11 сохранён; scope этого блока — deadline selection/enqueue.

## Воспроизведённая причина

scheduled.js загружал полные due repairs, затем enqueueRepairEvent для каждого
повторно читал order/recipients и upsert каждой пары. Всё выполнялось под одним
Organization lock/transaction.205 orders/один owner дали1031 SQL; новый budget14
упал.500 orders/три recipients дали5506 SQL. На1000 default5s transaction истекала
с P2028 и откатывала все новые события. Это не частично успешная доставка.

Два real-reader barriers также показали stale selection: после findMany другой
client изменял synthetic status/expectedAt, но старый scan всё равно создавал
DEADLINE по старому сроку. Это maintenance-writer fixture, не заявление о public
API bypass: обычные domain writers имеют свои locks/audit/FK поведение.
Baseline:5 новых cases pass/3 fail; результаты не перезаписывались.

## Исправление

scheduled-deadlines.js читает только id/expectedAt, keyset id ASC/gt, страницы100,
фиксированный cutoff now+24h. Каждая страница создаёт события одним parameterized
INSERT SELECT. SQL joins RepairOrder и active OrganizationMember того же tenant:
OWNER/ADMINISTRATOR или назначенный member. OR не дублирует назначенного admin.
Повторно проверяются открытый статус и равенство текущего expectedAt прочитанному.

Ключ остаётся точным JS deadline:id:Date.toISOString(), включая milliseconds,
offset normalization и early years; SQL даты в строку не форматирует. Уникальный
tenant/recipient/dedup conflict target и DO NOTHING сохраняют ранее созданные
IDs/state/attempts/leases/history. Изменение expectedAt создаёт новый ключ.

Прежний Organization lock и whole-tenant transaction охватывают все страницы и
LOW_STOCK. Ошибка поздней страницы откатывает ранние inserts; timeout не поднят.
Domain status/assignment/approval producers сохраняют enqueueRepairEvent, REST/
Socket.IO payload не изменён. Новых migrations/dependencies/отправок нет. ADR-047.

## Измерения на тех же orders/recipients

Реальные PostgreSQL/Prisma, isolated schemas, три recipients: owner/admin/assigned
technician. After меняет только synthetic expectedAt на1ms для эквивалентных новых
inserts, не сбрасывает старый outbox. Repeat использует тот же срок.

| Orders | Первый scan до → после, ms | SQL до → после | Событий после |
|---|---:|---:|---:|
| 0 | 12.37 →29.49 | 6 →6 | 0 |
| 100 | 766.29 →39.92 | 1106 →8 | 300 |
| 500 | 3724.27 →107.07 | 5506 →16 | 1500 |
| 1000 | timeout5016.50 →318.80 | 4993 partial →26 | 3000 |

На1000 observed lock:5000.96 →314.90ms. Repeat после:13.21/43.86/100.89ms для
100/500/1000, без duplicates. Cold empty scan в этой серии медленнее; empty repeat
3.68 →5.05ms. Cache/connection/планирование влияют на малые timings; это не SLA.
Old1000 bytes/SQL — частичная работа до rollback, не цена успешного полного scan.

Для500 реальные RepairOrder JSON results:607501 →43007 bytes; max rows в одном
result500 →100. На1000 after86012 bytes, max100. Это query-result JSON accounting,
не wire protocol или retained heap. Page projection содержит только id/expectedAt;
снимки full repairs/recipient arrays в Node больше не нужны.

Read-only EXPLAIN ANALYZE: page SELECT вернул100 rows через RepairOrder_pkey за
0.079ms. Candidate SELECT вернул300 rows за0.849ms, member tenant/user index;
optimizer выбрал scan1000 repairs + hash of100 candidates. DB работа не стала
O(pageSize) во всех планах; speculative index не добавлен. INSERT ради плана не
исполнялся. Сводка: [evidence/scheduled-deadlines.json](evidence/scheduled-deadlines.json).

## Фактические gates

- **8 новых real DB tests**:205 orders/несколько страниц и budget; cutoff equality/
  overdue/closed/null; tenant/active/admin/assignment и отсутствие double admin;
  legacy ISO keys0001/9999/milliseconds/offset, две independent consumers и
  сохранение in-flight lease/attempt; fault на третьей странице после200 реальных
  inserts с полным rollback; два stale-maintenance races; empty/inactive/changed
  deadline повторное планирование.
- Barriers останавливают настоящий reader; второй client выполняет собственный
  UPDATE и commit. Results не подменяются. Fault — PostgreSQL CHECK в собственной
  synthetic schema;200 успешных statement inserts наблюдались до rollback, а
  committed count после ошибки0. Прежние deadline/domain/stock suites сохранены.
- Focused suites: **38/38 pass**. Полный default Vitest: **445/445 pass**,0 failed/
  pending, exit0. Assertions/timeouts/include/parallel test scenarios не ослаблены.
- ESLint, Prisma validate/generate и migrate deploy свежих test schemas: exit0.
  npm ls --all и npm audit --audit-level=critical: exit0; прежний остаток audit
  3 moderate/5 high/0 critical не закрывается этим блоком.
- Android Expo export и portal Vite build: exit0; bash -n auto-codex.sh и Git
  diff --check: exit0. Trusted publisher проверяет tree/content policy/Gitleaks/
  outgoing history перед ordinary commit/push, с exact remote SHA confirmation.

Raw evidence: `.codex-progress/tmp/scheduled-deadlines-20261024-3emgmt_5/`;
команды: [tests/performance/README.md](../../tests/performance/README.md).
Fixture URLs, tokens, raw errors/plans/logs и builds остаются ignored. Email tests
используют только отдельный owned Mailpit. Пользовательские данные/volumes не
удалялись; старый PROGRESS diff исключён из commit. Runner/Skills/36 task journals
и authorship attestation не переписывались.

## Ограничения

Cursor временный и начинает обход заново при следующем scan. SQL проверяет
current data на statement snapshot, не держит постоянные locks всех repairs;
изменения вне пройденного cursor подхватит следующий scan. Whole-tenant atomicity
сохраняет срок удержания Organization lock до конца всех страниц. Output/fanout
и query plans зависят от данных; очень большие backlog или число tenants всё
ещё могут исчерпать timeout. Organization traversal пока прежний и остаётся
следующим capacity scope. Production/device/external delivery не проверялись;
эти результаты получены локально, без изменения GitHub billing.
