# Клиентский портал

`apps/customer-web` — React/Vite, read-only `/tracking/{64 hex}`. Команды:
`npm run dev -w apps/customer-web`, `npm run build -w apps/customer-web`.
Dev/preview проксируют `/api` на localhost:3000. Build не импортирует API/Prisma/ENV;
capability читается из URL и не сохраняется в storage. QR содержит только origin
и random tracking token, без номера заказа/PII.

С CX-04 API возвращает абсолютные tracking URL из доверенного `PORTAL_ORIGIN`.
Intake выдаёт raw capability один раз, а повторный запрос возвращает заказ без неё.
Явная ротация отзывает прежние ссылки; TTL задаётся настройкой организации1..30дней.
Mobile sharing и границы хранения/отзыва: [customer-links.md](customer-links.md).

GET `/api/v1/public/tracking/{token}/portal` добавляет latest estimate (строки tiyn,
approved отдельно от proposed), photos `{id}`, documents `{id,type,locale}`.
Старый tracking endpoint сохранён. GET ничего не согласует. Invalid/expired/
revoked/wrong scope одинаково дают 404; UI сообщает общую причину. Loading/network
error/429, ручное обновление и revalidation через 30 секунд; ошибка очищает старые
данные. ru/kk/en, responsive и system light/dark.

Attachment/Document customerVisible default false, additive migration
202610230017_portal_visibility. OWNER/ADMINISTRATOR своего tenant явно вызывает
PATCH `/repairs/{id}/portal-files/{photos|documents}/{fileId}` с `{visible:true|false}`.
Проверяется принадлежность файла заказу/tenant, audit атомарен. Публикация PDF
разрешает **всё его содержимое**, включая имя клиента в сохранённом snapshot:
сотрудник должен проверить документ перед выдачей доступа. Файлы автоматически
не публикуются. Отдельный staff UI управления публикацией не добавлен.

GET `/public/tracking/{token}/portal/{photos|documents}/{fileId}` повторно проверяет
capability/scope/expiry/revoke/opt-in, проксирует private S3 bytes без signed URL.
PDF проверяется по SHA-256, отдаётся attachment; JPEG inline; nosniff/no-store/
no-referrer. Файл другого заказа/tenant не выдаётся. Уже полученные байты не отозвать.

ADR-060: staff issue/revoke/visibility повторно проверяют live admin после
scoped Repair lock через transaction client в ReadCommitted. Portal list/details
после чтений заново проверяют исходную capability. После S3 GET один fresh query
проверяет capability и current file visibility/revocation вместе, до SHA ошибки
и выдачи bytes. Отозванная/истёкшая/private ссылка получает404; valid corrupted
PDF сохраняет503. Expiry проверяется также после DB lookup. SQL не охватывает S3,
поздний revoke после final admission не отменяет уже допущенный response.

Хостинг: build и `/api` на одном origin; SPA fallback `/tracking/*` → index.html.
На HTML и API обязательны Cache-Control:no-store, Referrer-Policy:no-referrer,
X-Content-Type-Options:nosniff. Исключить capability пути из access logs и analytics,
не подключать сторонние скрипты. Vite dev/preview уже выставляют headers;
production hosting не развёрнут. Approval UI относится к 07-04.

07-04/CX-05: выдаваемый абсолютный approval URL `PORTAL_ORIGIN/approval/{id}#token`
открывает отдельную страницу сметы. API использует проверенный origin конфигурации;
mobile переиспользует ShareLink для copy/system chooser/WhatsApp, без внешней отправки.
Mobile показывает этот URL; отправка клиенту выполняется вручную. Не помещайте
approval token в tracking QR. Просмотр ничего не подтверждает; выбор действия и
checkbox обязательны. Сетевой повтор того же payload использует прежний requestId.
Expiry/stale/revoked/replay требуют актуальной ссылки от мастерской. Это capability
consent без дополнительной проверки личности, не юридическая подпись.

Портал получает срок/историю/контакт через `/portal/details`. publicContact
настраивает OWNER через PATCH /organizations/{id}/settings, nullable/max 500;
это явно публичный текст. По умолчанию контакта нет. Private контакты и внутренние
комментарии никогда не выводятся. Сотрудник открывает сканер в «Ещё»: Camera
принимает только `ustadesk:document:<uuid>`, сервер требует live admin/tenant.
Production hosting должен сохранять SPA fallback для /approval/* и /tracking/*,
Cache-Control:no-store и Referrer-Policy:no-referrer (см. Vite preview config).
