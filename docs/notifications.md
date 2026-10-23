# Очередь событий и история уведомлений

08-01 реализует внутренний inbox сотрудников. `NotificationEvent` — transactional
outbox на получателя, `Notification` — единственная локальная квитанция события,
`NotificationAttempt` — сохранённые попытки. Доставка здесь означает запись в БД,
а не email, Expo push или WhatsApp. Каналы и адаптеры относятся к 08-02.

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
Каждые 250 ms обрабатывает одно событие; несколько API-процессов безопасно делят
очередь через PostgreSQL FOR UPDATE SKIP LOCKED. Захват — отдельная короткая
транзакция, с UUID lease token и арендой 30 секунд. Доставка проходит в следующей
транзакции: блокировка события, проверка token/срока, upsert уникальной квитанции,
итог попытки и terminal state. Никаких внешних действий внутри транзакции нет.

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
