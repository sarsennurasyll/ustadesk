# Клиентский портал

`apps/customer-web` — React/Vite, read-only `/tracking/{64 hex}`. Команды:
`npm run dev -w apps/customer-web`, `npm run build -w apps/customer-web`.
Dev/preview проксируют `/api` на localhost:3000. Build не импортирует API/Prisma/ENV;
capability читается из URL и не сохраняется в storage. QR содержит только origin
и random tracking token, без номера заказа/PII.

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

Хостинг: build и `/api` на одном origin; SPA fallback `/tracking/*` → index.html.
На HTML и API обязательны Cache-Control:no-store, Referrer-Policy:no-referrer,
X-Content-Type-Options:nosniff. Исключить capability пути из access logs и analytics,
не подключать сторонние скрипты. Vite dev/preview уже выставляют headers;
production hosting не развёрнут. Approval UI относится к 07-04.
