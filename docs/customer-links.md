# Клиентские ссылки при приёме (CX-04)

`PORTAL_ORIGIN` — доверенный origin портала, не адрес API. Development/test default:
http://127.0.0.1:5173; для телефона нужен доступный телефону адрес. Production
требует явный HTTPS origin без credentials/path/query/fragment. Ошибка старта
содержит только имя ENV. Host/X-Forwarded-* запроса не формируют capability URL.
startServer(env) явно передаёт origin в Express factories; `.env.example` и отдельный
production template обновлены. Это не выполняет deployment или внешний запрос.

## Выдача и отзыв

- Первый успешный POST /api/v1/repairs создаёт заказ и tracking capability в одной
  Organization-locked ReadCommitted транзакции после live session/role check.
  Ответ data.tracking={token,url}; URL абсолютный. PublicTrackingToken хранит только
  SHA256. REPAIR_CREATED audit включает trackingId, не URL/токен; дополнительной
  копии creation event нет.
- Повтор с тем же requestId возвращает тот же заказ без tracking. Не создаётся ещё
  одна capability; fingerprint conflict остаётся409. GET/list также не раскрывают
  raw token. При потере ответа ссылка невосстановима; staff явно заменяет её.
- POST /repairs/:id/tracking-links сохранён для отдельной выдачи (его url теперь
  абсолютный). POST /repairs/:id/tracking-links/rotate принимает строго пустой JSON:
  live OWNER/ADMINISTRATOR, scoped Repair lock, повторная tx auth после ожидания.
  Отзывает все неотозванные TRACKING_READ capabilities заказа и атомарно создаёт
  одну новую. TRACKING_ROTATED audit содержит id/count. Конкурирующие операции
  сериализуются: действующей остаётся последняя ссылка. Чужой tenant404,
  TECHNICIAN403, недействительная session401; никаких effects при отказе.

OrganizationSettings.trackingExpiresInDays — owner setting1..30, default30.
Используется intake/rotate; отдельный issue сохраняет validated expiresInDays.
Новая additive migration202610270026 добавляет column/default/CHECK; предыдущие
SQL не изменяются. Перед обычным обновлением dev/production сделать backup и
migrate deploy; здесь проверены новые test_run schemas и собственная синтетическая
контейнерная DB после backup. Постоянная dev/production DB не обновлялась.
Не применять reset/db push/shadow DB. Остальные public projection/file/expiry/
revocation guards сохранены; GET ссылки не подтверждает согласование или оплату.

## Mobile

Первый intake response открывает карточку с URL в локальном state. При закрытии
карточки URL отбрасывается. Повторное открытие не отзывает ссылку автоматически:
показывается явная кнопка создания/замены и предупреждение, что прежние перестанут
работать. Raw URL не записывается в SecureStore, query/mutation data, журнал или
notification receipt. Ротация не ставится в offline queue (networkMode always,
retry false); повторные быстрые нажатия блокируются ref и pending state. Ошибка
оставляет retry, предыдущий имеющийся URL не затирается. TECHNICIAN widget не видит.

ShareLink использует существующие themed Button/Label и ru/kk/en. Язык сообщения
можно выбрать отдельно. Текст — workshop name/order number/device manufacturer+
model/URL, не serial/internal notes/customer history. WhatsApp recipient — digits
без плюса, text percent-encoded. Проверка whatsapp://send — local platform query;
нет приложения/query error/open error — системный Share. Это composer, не отправка
через API; UI не обещает delivery. Copy требует фактический native success;
Android isSensitive и iOS localOnly защищают clipboard preview/device handoff.
Никакие реальные письма/SMS/WhatsApp сообщения в Goal не отправляются.

SDK-compatible expo-clipboard58.0.4 выбран из Expo58.0.19 bundledNativeModules.
Config plugin добавляет Android package-visibility query и iOS query scheme,
не incoming intents/SMS permission. Native config compilation подтверждена.
Expo Go использует свой manifest: custom query проверяется для standalone через
introspection; установленный WhatsApp на реальном Android/iOS пока не проверен.

## Проверки и открытые ограничения

Private evidence `.local/tmp/cx-04-20261027/`:
- before.json: пять реальных HTTP regressions воспроизводили отсутствие feature.
- backend-isolated.json:18/18 real DB/HTTP/config/OpenAPI checks; выдача/rotation,
  tenant/role, concurrency/idempotency, TTL CHECK, post-lock downgrade и rollback
  всей intake транзакции при trigger rejection в отдельной test schema.
- Новый suite изолирован от intentional IP exhaustion старого task-07-01; limiter
  не сбрасывается и не ослабляется. Старый relative-url assertion заменён strict
  origin/path/query/hash assertions под согласованный CX-04 contract.
- sharing-components.json:9/9 pure/native-boundary/component checks; реальный
  React component/state/controls, native host/I/O isolated, ru/kk/en/light/dark,
  error/retry/copy/double-tap/fallback. Это не native-device proof. Renderer pinned
  к React19.3.0, сообщает deprecation warning (не скрыт); native run остаётся отдельным.
- native-config-tests.json:2/2, настоящий Expo introspection/Android+iOS manifests.

Native API36/read-only Go58 run `native/sharing-attempt7.log` и реальные
`after-sharing-results.json`:9/9 PASS. Подтверждены existing-card explicit rotation,
реальный сетевой отказ через removal только emulator reverse (server unchanged),
retry, native Clipboard acknowledgment/sensitive overlay, missing-WhatsApp system
chooser, no extra rotation for Copy/Share, intake memory seed без rotate, discard
on card close и TECHNICIAN UI without link controls. Screenshots reviewed.

Ранние failed attempts сохранены в native/attempt*/: initial/HMR REMOVE_ROUTES
warning до sharing; redirectTo candidate не помог и отменён; parser старого Android
foreground field и Label-vs-EditText scrolling oracle исправлены. Foreground parser
имеет4 positive/negative regressions в mandatory Python quality suite. Старые
проверки и лимиты не ослаблены, реальный chooser доказывается foreground state,
не историей activities. Новый сценарий сохраняет прежние synthetic records и
сравнивает приращение audit, не очищает данные между повторами.

Stack.Protected не менялся. После закрытия уже зафиксированного dev toast стабильный
bundle прошёл все9 checks, включая обычные logout/login/organization switch, без
новых REMOVE_ROUTES warnings (счётчик3 сохранился). Начальный dev warning остаётся
открытым: cold/HMR root cause не доказан и не объявлен исправленным. Это не
сертификация production/navigation, физического телефона, iOS или установленного
WhatsApp. Полный cumulative gate завершён; CX-04 VERIFIED, публикация подтверждена.

Container runtime: `container-smoke.json`36/36 TLS/HTTP/isolation/health checks,
включая новый intake URL с реальным HTTPS origin/портом, retry без raw capability,
рабочий public portal, отзыв старой/работоспособность новой ссылки. Собственный
CX-02 local project пересобран с текущими API/migration sources; перед026 сохранён
pg_dump и проверен pg_restore --list. Migration применена один раз, исходные volumes
сохранены; после проверки только свои контейнеры остановлены. Внешний deploy не выполнялся.

Первый full gate `.local/quality/20261027-210827-88455c86/`:788/790 app,2 failed.
Legacy task-08-01 ожидал raw tracking и в повторном intake response; его раннее
падение оставило pending event для следующего claim test. Исправлен только контракт
одноразового ответа: persisted order равен, tracking отсутствует на retry, в БД одна
capability. Rollback/dedup/claim assertions сохранены, worker unchanged. Focused
`outbox-contract.json`16/16 PASS. Повторный full gate
`.local/quality/20261027-211509-9f4dff61/`:790/790 app,88 Python, Prisma validate/
generate, lint, critical dependency audit, Android export, portal build и
независимый HTTP/DB probe PASS;0 skipped. Audit:4 High/0 Critical, прежние открытые
риски описаны в SECURITY.md. Private runtime/ENV/evidence не публикуются.

## Публикация CX-04 — 2026-10-28

Feature commit `62689133a0c73a890a7a134a82088c9c33c027c5` опубликован обычным push в
`codex/ustadesk-development`. Точный SHA подтверждён через remote и GitHub API;
оба GitHub login author/committer — `sarsennurasyll`, обе Git identities совпадают
с заданными владельцем. Только57 reviewed CX-04 files, без CX-07 и private runtime.
Точный staged snapshot повторно прошёл37/37 focused checks. Первая подготовка
этого private test root остановилась из-за отсутствующего локального Prisma CLI;
добавлены только dependency links внутри .local, исходники/проверки не менялись.
Full790/790,88 Python,36 TLS/container и9 Android evidence сохранены.
Открытые dev navigation warning/High findings и device limitations остаются.
