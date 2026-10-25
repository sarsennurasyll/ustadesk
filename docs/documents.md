# Документы PDF

POST `/api/v1/documents`: `{repairOrderId,type,locale?,requestId?}`.
Типы: INTAKE, DIAGNOSTIC, ESTIMATE, WORK_COMPLETION, DELIVERY, WARRANTY.
Locale ru (default), kk, en. OWNER/ADMINISTRATOR активной организации;
TECHNICIAN не получает финансовые документы. Чужой заказ/документ → 404,
нет сессии → 401, запрещённая роль → 403, неизвестные поля → 400.
Диагностике требуется заключение, смете — сохранённая версия, иначе 409.

GET `/api/v1/documents/{id}/download` возвращает application/pdf attachment;
каждый запрос проверяет live session/RBAC/tenant, без публичного URL и presigning.
Tracking/approval capability не разрешает download. Заголовки private/no-store,
no-referrer, nosniff. Скачивания записываются в audit, storage keys не выдаются.

ADR-059: после S3 GET/SHA-256 admin/tenant проверяется заново в короткой
ReadCommitted audit transaction до/после INSERT. Сам INSERT может ждать FK lock;
при потере доступа audit откатывается и PDF не возвращается. Create проверяет
pinned member/tenant после capture до receipt/render и после Organization lock
до persistence/retry. Auth использует transaction connection. Snapshot остаётся
RepeatableRead, S3/rendering вне SQL. Поздний отзыв после final admission не
отменяет уже допущенный HTTP response.

Согласованный RepeatableRead snapshot содержит название и реквизиты организации,
номер/дату, клиента/устройство, данные приёма, диагностику, последнюю смету с
позициями и публичные работы, целочисленный финансовый баланс в тиынах.
PRIVATE работы, телефоны, email и внутренние заметки не включаются.
Реквизиты задаёт OWNER через существующий PATCH organization settings,
поле requisites (nullable, максимум 2000 символов). Пока они не заданы, печатается —.
Гарантийные условия и подтверждение сторон заполняются на бумаге; графическая
подпись/юридическая электронная подпись не имитируются.

Снимок и PDF после создания не обновляются API; изменения исходных записей
требуют нового документа. SHA-256 сохранённых байтов проверяется перед download;
замена/порча файла → 503. Доступ администратора БД не является границей ACL API.
Опциональный requestId обеспечивает повтор и конкурентную выдачу одного документа
с одним audit; изменение type/locale/order/actor с этим ключом → 409.
Без requestId каждый POST создаёт новый документ.

Используется существующий loopback S3 adapter/private bucket. PDF загружается
после чтения snapshot и до атомарного сохранения Document+audit. При отказе DB
или проигранном конкурентном retry новый объект удаляется. Авария процесса между
upload/commit может оставить приватный orphan; автоматический GC не реализован.
ENV и конфигурация bucket совпадают с attachments; внешних отправок нет.

PDFKit, лицензированный Noto Sans (`@fontsource/noto-sans/LICENSE`, SIL OFL-1.1)
с встраиванием subset fonts и выбором по наличию glyph. Цены форматируются BigInt,
поддерживаются страницы при длинном содержимом. QR содержит только непривилегированный
opaque staff locator `ustadesk:document:<uuid>` без PII. Сканер и публичный QR-портал
не входят в 07-02.

Проверка: `vitest run tests/tasks/task-07-02.test.js tests/unit/documents.test.js`:
реальные Express/PostgreSQL/S3, шесть PDF, PDF.js parser/text/pages и FontFile,
tenant/role/session, snapshot/restart/retry/concurrency/integrity. Сгенерированные
PDF остаются только в локальном private S3, fixtures PDF в Git не добавляются.
Визуальный review печатных страниц, native/device и production не выполнены.

07-04: staff сканер теперь доступен в mobile «Ещё», CameraView принимает только
opaque document locator и разрешает его через GET /documents/{id} с live
OWNER/ADMINISTRATOR/tenant проверкой; customer tracking QR не принимается.
Metadata lookup не выдаёт storageKey/download URL. См. ADR-029.
