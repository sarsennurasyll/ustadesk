# Очередь событий и история уведомлений

08-01 реализует внутренний inbox сотрудников. `NotificationEvent` — transactional
outbox на получателя, `Notification` — единственная локальная квитанция события,
`NotificationAttempt` — сохранённые попытки. Доставка здесь означает запись в БД,
а не email, Expo push или WhatsApp. Каналы 08-02 описаны ниже.

Источники: назначение при приёме/смене исполнителя, смена статуса, решение по
согласованию. Producer вызывается с той же Prisma transaction, что изменение
заказа/решения и audit. Откат отменяет и событие. Ключ доменного события + tenant +
получатель уникален; intake/approval retries и повтор неизменённого назначения не
создают новые события. Статус и согласование получают активные OWNER/ADMINISTRATOR
и назначенный сотрудник; назначение — новый исполнитель. Никаких внутренних
комментариев, контактов клиента, capabilities или текста ошибок в payload нет.
`DEADLINE`/`LOW_STOCK` зарезервированы в типах; планировщик этих сигналов в 08-01
ещё не реализован. Склад/финансы не изменены.

Worker запускается вместе с API и останавливается перед отключением Prisma.
За один последовательный цикл обрабатывает не более одного inbox event и одного
channel. После progress следующий цикл запускается через timer0 с уступкой event
loop; только idle/error cycle ждёт 250ms. Готовый backlog не получает искусственную
паузу между каждой доставкой. Успешная запись RETRY channel также progress, но
availableAt по-прежнему запрещает преждевременный повтор. Циклы не перекрываются;
несколько API-процессов безопасно делят очередь через PostgreSQL FOR UPDATE SKIP
LOCKED. Захват — отдельная короткая
транзакция, с UUID lease token и арендой 30 секунд. Доставка проходит в следующей
транзакции: блокировка события, проверка token/срока, upsert уникальной квитанции,
итог попытки и terminal state. Никаких внешних действий внутри транзакции нет.

Остановка завершает уже начатый scan/claim/delivery, но после scan и inbox await
проверяет stop перед новым захватом. Новая channel delivery после stop не начинается;
уже начатая доставка завершается по прежним lease/fencing правилам. Timer отменяется,
stop promise ожидает текущий цикл до отключения Prisma. Поведение/замеры:
tests/integration/notification-worker.test.js, docs/audit/REMEDIATION_10.md.

Ошибка БД откатывает квитанцию и записывает FAILED/LOCAL_DELIVERY_FAILED. После
сбоя процесса STARTED сохраняется до истечения аренды, затем становится
ABANDONED/LEASE_EXPIRED. Следующая попытка разрешена через 1/2/4/8 секунд;
функция backoff ограничена 60 секундами. Предел — 5 захватов, затем DEAD, без
автоматического сброса или удаления истории. Старый token не может завершить
повторно захваченное событие. Если БД недоступна и запись ошибки невозможна,
событие остаётся под арендой и восстанавливается тем же способом. Неактивный
получатель даёт SKIPPED без квитанции. DEAD требует диагностики оператором;
публичного retry/mutation endpoint нет.

GET `/api/v1/notifications?page=1&pageSize=20` возвращает data.items/pagination;
GET `/api/v1/notifications/{id}` — data одного события. Видны только события
текущего активного membership в подтверждённой организации, включая pending,
retry, terminal и историю попыток. OWNER не получает чужой inbox. pageSize ≤100,
page ≤100000; неизвестные query fields отклоняются. Чужой ID — 404, без Bearer —
401, malformed query/UUID — 400. Ответы no-store. Wire fields: id, kind,
repairOrderId, state, createdAt, notification (null или id/eventId/createdAt),
attempts (number/state/errorCode/startedAt/finishedAt). Lease и dedup key скрыты.
Клиент переводит kind/state стабильными кодами; UI этой подзадачей не меняется.

Проверка: `npm run lint`, `npm run test:unit`,
`npx vitest run tests/tasks/task-08-01.test.js`, накопленные task/integration suites.
Тесты используют выделенный localhost PostgreSQL и новые test_run schemas через
migrate deploy. Два независимых соединения проверяют claim/dedup, crash fencing,
backoff, retry ceiling; реальный CHECK fault после вставки квитанции доказывает её
откат при ошибке terminal update. Дополнительно HTTP tenant/recipient ACL и FK.
Тестовая fault constraint остаётся только в своей isolated schema; reset/cleanup нет.

Миграция `202610230019_notifications` additive, без backfill. SQL сгенерирован
из двух schema datamodels без URL/shadow DB. Применение — migrate deploy.

## Локальные каналы (08-02)

В существующих organization settings добавлены notificationEmail/notificationPush
(false по умолчанию); запись только OWNER, scope и блокировка организации прежние.
Включение действует на новые inbox receipts; старые события не backfill. В той же
транзакции создаются unique eventId/channel NotificationDelivery и snapshot locale.
При отключении канала ожидающие записи становятся SKIPPED при следующей проверке
перед отправкой; уже начатый SMTP вызов отменить нельзя.
Неактивный membership также SKIPPED. Inbox DELIVERED не означает успех SMTP.

Worker после inbox обрабатывает один канал через SKIP LOCKED/30s fenced lease.
Этот порядок сохраняет продвижение обеих очередей в каждом активном цикле.
SMTP вызывается вне транзакции; результат фиксируется только с живым token.
Пять попыток, backoff 1/2/4/8s, затем DEAD. Истёкшая lease даёт ABANDONED/
LEASE_EXPIRED и тот же backoff; история ограничена пятью записями. Mailpit
acceptance -> channel DELIVERED, ошибка -> RETRY/MAIL_UNAVAILABLE. Только
literal loopback SMTP_HOST и валидный SMTP_PORT из runner ENV, без DNS aliases,
TLS/credentials/external service. Runner должен направлять порт на локальный
Mailpit (mapped host port допустим); адаптер не умеет идентифицировать SMTP-сервер
по протоколу. MAILPIT_URL нужен тестам для проверки фактического письма через
локальный HTTP API. Отсутствие конфигурации -> terminal UNCONFIGURED.

SMTP at-least-once: при падении после приёма письма возможен повтор. Стабильный
Message-ID `<delivery-id@notifications.example.test>` помогает сопоставлению,
но не обещает exactly-once. Нет автоматического сброса DEAD/UNCONFIGURED.
Экспоненциальные задержки и состояние не смешиваются с inbox retry budget.
EXPO всегда UNCONFIGURED/EXPO_UNCONFIGURED, даже если ключи заданы; SDK/внешнего
запроса нет. Тексты generic по kind на ru/kk/en, без customer PII/внутренних заметок.

GET history сохраняет старые поля и добавляет messages.ru/kk/en {subject,text},
channels [{channel,state,attempts,history}]. Не возвращаются email, lease или
transport error details. POST `/notifications/{id}/whatsapp`, strict {phone: E.164,
locale?: ru|kk|en}, возвращает {url,state: LINK_ONLY}. Тот же own-recipient tenant
ACL; чужой ID 404, anonymous 401, invalid input 400. Не пишет delivery, не отправляет.
Mobile «Ещё» показывает history/settings, локализованные состояния, retry/refetch,
pagination, offline/error/empty и форму номера, открывающую только подготовленный
WhatsApp текст по явному действию пользователя. Отправку подтверждает сам пользователь
в WhatsApp. Темы сохранены. Socket/reconnect resync относится к 08-03.

## Планировщик и низкий остаток

Минутный scan в scheduled.js создаёт DEADLINE для незавершённых заказов с expectedAt
не позднее следующих24 часов (dedup на значение deadline) и LOW_STOCK один раз на
UTC день для active OWNER/ADMINISTRATOR. Stock predicate: quantity-reservedQuantity
<=minimumQuantity, включая равенство/нулевой остаток. Recipient и item обязаны
принадлежать той же организации. Notification state/delivery и REST contract прежние.

LOW_STOCK теперь создаётся одним parameterized INSERT SELECT на tenant в прежней
transaction после захвата Organization lock, общего со stock writers. Inventory
и member arrays не загружаются в Node; per-pair upserts удалены. Уникальный ключ
organizationId/recipientId/dedupKey и ON CONFLICT DO NOTHING сохраняют исходные
event IDs, attempts, leases и receipts при повторном/параллельном scan. Новые UUID
выдаёт pg_catalog.gen_random_uuid(), остальные pending/default timestamps — БД.
История не переписывается, сбой statement откатывает прежнюю tenant transaction.

ADR-046, audit/REMEDIATION_11.md и scheduled-stock.test.js описывают actual SQL
budget, UTC/role/tenant tests и обе последовательности гонки с реальным stock
movement/ledger. Сокращён срок удержания lock в измеренном workload; lock не снят.
SQL output всё ещё растёт как qualifying items × recipients; большой fanout не
получил бесконечный timeout. Обход организаций описан ниже отдельно.

## Пакетный DEADLINE scan

scheduled-deadlines.js читает только id/expectedAt страницами100 по id ASC/gt,
с фиксированным cutoff now+24h. Просроченные заказы входят; null expectedAt и
DELIVERED/CANCELLED/DECLINED исключаются. Каждая страница даёт один bulk INSERT
SELECT с tenant-scoped RepairOrder/OrganizationMember: active OWNER/ADMINISTRATOR
или назначенный member, без дубля, если назначенный уже администратор.

Ключ deadline:id:expectedAt.toISOString() по-прежнему строится в JS, сохраняя
старые milliseconds/UTC/early-year значения. SQL проверяет, что expectedAt
по-прежнему равно прочитанному значению и статус остаётся открытым на момент
INSERT statement snapshot; stale selection пропускается. Повторный scan не
перезаписывает существующий event/lease/attempt. Новое значение expectedAt даёт
новый ключ. Это snapshot-проверка, не непрерывная блокировка всех repair rows.

Все страницы остаются в прежней Organization-locked transaction: сбой последней
откатывает и предыдущие inserts. Progress cursor временный, не durable replay;
новые/изменённые строки вне пройденного cursor проверяются следующим минутным
scan. В Node не материализуются полные orders/recipient arrays, но DB работа и
число output rows всё ещё зависят от fanout. ADR-047, audit/REMEDIATION_12.md,
scheduled-deadlines.test.js и tests/performance/scheduled-deadlines.js.

## Обход организаций и частичные ошибки

scheduled.js читает только Organization.id страницами100 по id ASC/gt. Вызов
фиксирует now/cutoff/UTC день для всего обхода. Cursor живёт только в памяти;
следующий scan начинает заново, сохраняя существующие dedup keys и receipts.
Новая организация с id до пройденного cursor попадёт в следующий scan. Это не
единый snapshot всех tenants и не durable checkpoint.

Ошибка tenant откатывает всю его transaction, включая DEADLINE и LOW_STOCK,
но не прекращает обход других организаций. После обхода функция выбрасывает
первую ошибку; массив всех ошибок/tenant IDs не накапливается. Ошибка чтения
страницы немедленно отклоняет вызов. Worker по-прежнему пишет только фиксированный
NOTIFICATION_SCAN_FAILED без raw SQL/PII; inbox также обрабатывается между tenants.
Частичный успех не выдаётся за успешный scan; неудачный tenant повторится при
следующем минутном обходе, успешные события останутся неизменными.

При остановке worker после текущего page read/tenant transaction не начинает
новый tenant или inbox/channel claim. Уже начатая tenant transaction завершается
или откатывается обычным способом; затем shutdown дожидается результата.
shouldStop — внутренний checkpoint, не HTTP параметр. Прежние locks/transaction
timeout/RBAC/leases сохранены; новые схемы, endpoints и доставки не добавлены.

ADR-048, audit/REMEDIATION_13.md и scheduled-tenants.test.js покрывают границы
страниц, реальные SQL faults, rollback/retry и stop races. На1000 synthetic
организаций max query result уменьшился1000→100 IDs. Полный scan всё ещё делает
работу для каждого tenant; долгий lock или
большой fanout по-прежнему может задержать доставку. Это не ограничение всей
латентности/heap и не production SLA.

## Доставка между организациями

Worker передаёт внутренний betweenTenants hook: после завершения/rollback одной
tenant transaction выполняется один обычный inbox claim/delivery и один channel
claim/delivery. При успехе очередь проверяется снова на следующей границе tenant;
при пустой очереди/ошибке — не чаще одного такого прохода за250ms в пределах scan.
После завершения scan обычный adaptive drain продолжается как прежде. Callback
не вызывается под Organization lock; внешнее I/O не удерживает этот tenant-lock.

Это одна последовательная promise chain, без нового background loop/таймеров/
параллельных scans. Stop проверяется до новой организации и перед обоими claims;
дожидается in-flight работы. Ошибка claim фиксируется только безопасным
NOTIFICATION_WORKER_FAILED и не прерывает планирование остальных tenants.
Ошибка tenant по-прежнему отклоняет scan после обхода. Leases/fencing, persisted
availableAt/attempts, recipients, SMTP/Expo settings и dedup не изменены.

Четыре real-DB regressions: scan-delivery.test.js. Два ready inbox/EMAIL доходят
до завершения последней организации, future RETRY остаётся прежним; независимый
client получает Organization FOR UPDATE NOWAIT во время inbox transaction;
остановка не начинает следующий tenant/channel;150 пустых tenants не вызывают
poll для каждого. Реальный CHECK fault claim UPDATE не выдаёт ложный receipt и
не останавливает tenant producer. ADR-049, audit/REMEDIATION_14.md.

Медленный первый tenant, page read, один большой fanout или SMTP по-прежнему
задерживают следующую границу. Доставка увеличивает длительность всего scan и
добавляет idle poll SQL; это измеренное улучшение времени первого результата при
многих tenants, не отдельный SLA или полная независимость scheduler/delivery.
