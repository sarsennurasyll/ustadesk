# S3 и SMTP — конфигурация CX-01

Локальная среда: [development.md](development.md). Все реальные проверки сейчас
выполняются на loopback MinIO/Mailpit и изолированной PostgreSQL schema.
Поддержка удалённых адаптеров не означает разрешение подключать реальные
провайдеры, отправлять письма или запускать production в этой Goal-сессии.

## S3

| ENV | Поведение |
|---|---|
| S3_ENDPOINT | Внутренний origin S3 для HEAD/PUT/GET/DELETE; без userinfo/query/fragment/path-prefix |
| S3_PUBLIC_ENDPOINT | Необязательный origin только для подписи клиентского GET; default S3_ENDPOINT |
| S3_ALLOW_REMOTE | Default false в development/test, true в production; `.env.example` явно false |
| S3_FORCE_PATH_STYLE | Default true; false включает SDK virtual-host addressing |
| S3_REQUIRE_PRIVATE_BUCKET_CHECK | Default true локально; false для remote production включает обязательную проверку Block Public Access |
| S3_BUCKET / REGION / ACCESS_KEY_ID / SECRET_ACCESS_KEY | Один и тот же private bucket, region и credentials у backend и signer; REGION default us-east-1 |

Production remote origins принимаются только с HTTPS. Неверные URL/флаги и
неполные credentials при заданном production endpoint блокируют startServer до
Prisma/listener; ошибки содержат только имена ENV. Неуказанное хранилище честно
недоступно. Development без новых ENV сохраняет loopback/strict policy behavior.

Раздельный signer не отправляет запросы на public endpoint; он подписывает реальный
SDK GetObject URL на60s. Private фото по-прежнему требуют live tenant/assignment/
attachment ACL до и после signing. Сам bearer URL действует до expiry или удаления
объекта; мгновенного отзыва уже выданной подписи нет. Portal file proxy и PDF
используют внутренний клиент, не раскрывают storage URL и сохраняют свои проверки.

Для телефона public origin должен быть доступен телефону и вести к тому же S3.
В локальной LAN можно явно включить S3_ALLOW_REMOTE=true и задать public origin
MinIO; это не адрес Express API/портала. Gateway должен сохранять подписанный Host,
путь и query: простая подмена хоста в готовом URL нарушает подпись. Не размещать
секреты в URL. Настоящее устройство, TLS gateway и remote credentials проверяются
отдельно после соответствующего разрешения; локальный тест использует отдельный
loopback origin и реальную MinIO signature verification/image download.

Приватность не выводится только из отсутствия object ACL. По умолчанию remote
production требует, чтобы S3 GetPublicAccessBlock вернул все четыре true:
BlockPublicAcls, IgnorePublicAcls, BlockPublicPolicy, RestrictPublicBuckets.
Ошибка/отсутствие/частичная конфигурация — STORAGE_UNAVAILABLE. Любая bucket policy
при этих блоках не становится публичным доступом. Для S3-compatible провайдера без
этого API можно явно включить S3_REQUIRE_PRIVATE_BUCKET_CHECK=true: требуется
NoSuchBucketPolicy/NoSuchPolicy и bucket ACL только с CanonicalUser владельца.
Любая policy, Group/foreign grant, неизвестный owner или ошибка блокируют доступ.
Локально сохраняется прежний NoSuchBucketPolicy gate. Никакой из режимов не
отключает privacy gate. Приложение не ставит public ACL; owner отдельно ограничивает
IAM/administrative права и проверяет Object Ownership/private objects у провайдера.
Эти проверки не являются аудитом всей внешней инфраструктуры (ADR-063).

В production приложение не создаёт отсутствующий bucket. Provisioning и IAM для
HEAD/GET/PUT/DELETE и выбранного privacy API выполняются отдельно. В development
сохраняется создание нового локального bucket при404, без удаления старых данных.

## SMTP

Без SMTP_ALLOW_REMOTE=true допустимы только literal loopback SMTP_HOST/PORT.
Прежний Mailpit default: secure=false, ignoreTLS=true, без auth, синтетический from.
Некорректный standalone adapter остаётся UNCONFIGURED, не делает DNS/SMTP вызовов.
Startup дополнительно проверяет синтаксис всех заданных ENV через Zod.

SMTP_ALLOW_REMOTE=true требует HOST, PORT, USER, PASSWORD и одиночный SMTP_FROM
(адрес или display name <address>, без CRLF/multiple recipients). SMTP_SECURE=true
использует implicit TLS; false — обязательный STARTTLS (requireTLS=true).
В обоих случаях ignoreTLS=false, certificate verification включена и minVersion
TLSv1.2. Auth берётся только из ENV; TLS/auth/factory errors не дают plaintext
fallback или ложного DELIVERED. Timeouts3/3/5s и закрытие транспорта сохранены.
Nodemailer accepted означает приём SMTP, не доставку в почтовый ящик адресата.

Recovery и invitations используют эту конфигурацию при явном remote opt-in.
Для **notification email** дополнительно нужен NOTIFICATIONS_EXTERNAL_ENABLED=true,
а также включённый канал и live membership/preferences. Default false сохраняет
external notifications UNCONFIGURED. Это не разрешает отправку из Goal-сессии.
Expo push остаётся UNCONFIGURED, WhatsApp — ссылка без отправки. Retry/leases/
idempotency workers и границы SQL транзакций не менялись.

Pino уже скрывал S3_SECRET_ACCESS_KEY и SMTP_PASSWORD; проверены реальные top-level
и nested structured records. Новые helpers не логируют ENV/options/provider errors.
startServer(env) передаёт один storage и SMTP settings в routes, invitations,
notification/deletion workers; явный env не подменяется ambient process.env.

## Доказательства и ограничения

`tests/unit/integration-transports.test.js`: real SDK presigning, external SDK/SMTP
I/O boundaries isolated, TLS/auth/from/config failures, public bucket rejection,
no implicit production provisioning, logger redaction.
`tests/integration/configured-storage.test.js`: реальный Express listener + отдельная
PostgreSQL schema + MinIO, отличный от backend клиентский origin, upload/download,
unsigned403, tenant401/404, PDF и live portal publication/revocation.
Существующие Mailpit recovery/invitation и storage/access race suites сохраняются.
Нет утверждения о реальном телефоне, cloud delivery, production или release readiness.

Источники технического уточнения: [AWS public access mechanisms](https://docs.aws.amazon.com/AmazonS3/latest/userguide/granting-public-access.html),
[AWS Block Public Access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html),
[Nodemailer SMTP/TLS](https://nodemailer.com/smtp).
