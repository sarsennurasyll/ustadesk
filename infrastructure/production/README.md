# CX-02 — подготовка развёртывания (реальный VPS не запущен)

Здесь отдельный Compose для API, portal, PostgreSQL17, one-shot migrations и TLS
reverse proxy. Это не замена локальному `infrastructure/compose.yaml`. Все имена
volumes принадлежат выбранному project. Не использовать dev project name,
production credentials/data или `down -v`/prune/reset при локальной проверке.

API image: pinned Node24 multi-stage, scoped npm ci, production dependencies,
build-only Prisma generator, UID1000, read-only root, health SQL через `/health`.
Migration target содержит CLI, запускает только migrate deploy перед API; ошибка
останавливает запуск. Portal image содержит Vite static build, Caddy на8080 с
удалённой low-port capability, UID1000/cap_drop ALL. Gateway сохраняет `/api` и
`/socket.io`, security headers/no-store; только он публикует host ports. Данные,
сертификаты и PostgreSQL не включаются в image. Logs: Docker json-file10MiB×3;
access logging отключён, чтобы не сохранять capability tokens из URI.

Node/Caddy multiarch manifest digests проверены27.10.2026 (arm64/amd64 доступны).
Это не security certification image/host. PostgreSQL17/ARM signal11 из прежней
локальной среды остаётся отдельным риском: нельзя считать его исправленным.

## ENV и локальная проверка

`.env.production.example` содержит только placeholders. Production ENV должен
храниться вне checkout, mode0600; никогда не выводить `compose config` без `--quiet`
в публичный лог. PASSWORD в DATABASE_URL должен быть URL-encoded и совпадать с
POSTGRES_PASSWORD; существующий volume не меняет пароль от редактирования ENV.
JWT secrets — независимые случайные значения. S3/SMTP без конфигурации честно
недоступны; до настоящего запуска нужны private KZ S3 и approved TLS SMTP
(см. ../../docs/integrations.md). Health API не подтверждает эти адаптеры.
PORTAL_ORIGIN обязателен: HTTPS origin клиентского портала, без path/credentials;
он используется для абсолютных tracking URL и не выводится из Host запроса.
CX-04 требует additive migration026 до API (обычный one-shot migrate deploy).

На этой машине проверка использует private `.local/tmp/cx-02-20261027/smoke.env`,
project `ustadesk-cx02-20261027`; создаётся отдельная synthetic DB. Команды из корня:

```bash
docker compose --project-name ustadesk-cx02-20261027 \
  --env-file .local/tmp/cx-02-20261027/smoke.env \
  -f infrastructure/production/compose.yaml \
  -f infrastructure/production/local.compose.yaml config --quiet
# build migrate, api, web; затем up --detach --wait --no-build.
```

Local override публикует только случайный127.0.0.1 TLS port и использует Caddy
internal CA вместо ACME. `skip_install_trust` не меняет trust store host. Проверка
копирует только public root certificate из своего Caddy volume в private evidence;
`tests/operations/container-smoke.py` использует явный CA и проверяет отказ без CA,
реальные register/login/me, ошибку пароля, health/portal/assets/Socket.IO routing,
UID/CLI/private-context/capability/ports/health/migrate. TLS verification не отключается.
Контейнеры можно безопасно остановить `compose ... stop`; volumes не удалять.

Новый checkout должен создать собственный private ENV/уникальный project; не
копировать текущие пароли. Пример CI проверяет только config с placeholders, не
запускает ACME или deployment. Настоящий public bind/domain запрещён в Goal без
нового разрешения. Внешний deployment, provider ownership и device QA — BLOCKED.

## Обновление, откат и восстановление

Порядок будущего согласованного обслуживания: проверить encrypted backup и object
copy, собрать versioned images, остановить записи, one-shot migrate deploy, затем
API/web/gateway и health/tenant/workflow smoke. При ошибке миграции не продолжать,
не применять reset/baseline/resolve автоматически. Откат — предыдущие app images
только при совместимой additive schema; SQL migration назад не редактировать.
При несовместимости — новая forward migration или отдельно утверждённый restore
в новую БД после backup. Данные/volumes не заменять автоматически.

`scripts/operations/encrypted-backup.js` использует совместимые pg_dump/pg_restore
и OpenSSL CMS AES-256-GCM + RSA-OAEP/SHA256. `pg_dump` направляется прямо в encryption
pipeline; plaintext на source backup disk не создаётся. Файл публикуется атомарно
без перезаписи, mode0600/parent0700; ошибки source/encryption не создают успешный
backup. Пароль DB — ENV дочернего процесса, не argv; секреты/SQL stderr не печатаются.

На backup host нужен только **public recipient certificate** (RSA). Private key
хранится отдельно, mode0600; не переносить его на source host или в Git. Для drill
нужен OpenSSL с поддержкой CMS GCM; несовместимый binary даёт ошибку без fallback.
OPENSSL_BIN и PG_BIN_DIR явно выбирают существующие tools. Примеры после настройки
private ENV оператором (не запускались на production):

```bash
node scripts/operations/encrypted-backup.js backup \
  --recipient /secure/backup-recipient.pem --output /secure/backups/new-snapshot.p7m
# --allow-remote требуется явно, если DB не loopback; не запускается из Goal.
node scripts/operations/encrypted-backup.js restore-drill \
  --input /secure/backups/new-snapshot.p7m --recipient /secure/backup-recipient.pem \
  --key /secure/backup-private.pem
```

Restore-drill принимает только localhost/ustadesk_test + generated test_run schema;
дешифрует с обязательной integrity check до CREATE DATABASE, затем восстанавливает
в новую ustadesk_restore_* DB без --clean. Это **не** инструмент production restore.
Проверки API/tenant/FK и сохранности источника обязательны; tests/integration/
encrypted-backup.test.js выполняет их на реальных данных. Новый target DB и
private decrypted archive остаются для диагностики, не публикуются.

`backup-daily.sh` предоставляет один явный запуск с private ENV из `.env.backup.example`.
Проверены настоящие local dump/encryption и отказ без обязательного recipient.
`ustadesk-backup.service/.timer` — только шаблоны ежедневного запуска с отдельным
непривилегированным user. Ничего не установлено и не включено на macOS/Linux.
Основной Compose не публикует PostgreSQL. Для host backup job подготовлен отдельный
`backup-access.compose.yaml`: только127.0.0.1 и явный BACKUP_DB_PORT (например15432),
без default/public bind. Оператор проверяет свободный порт и согласует доступ;
конфликт порта завершает запуск ошибкой, чужой процесс не останавливается.
DATABASE_URL backup job указывает на этот loopback port, не на Docker DNS `db`.
Backup reader role/права и remote pull-copy настраиваются отдельно после разрешения.
Перед установкой оператор проверяет tools/paths/permissions и внешний private ENV;
private key отсутствует на source host. CMS AEAD проверяет целостность ciphertext,
но не удостоверяет автора файла: нужен доверенный immutable backup destination.

Ежедневное расписание, off-host encrypted DB copy и object copy остаются отдельной
операторской настройкой после разрешения. Предпочтительна pull-copy с backup host
в Казахстане и immutable/versioned destination; ключ дешифрования отдельно.
Для объектов — существующий rclone/mc с private config и copy (без delete/mirror
purge), hash inventory и restore SHA256; одной DB копии недостаточно. RPO/RTO,
retention, расходы, host/provider и удаление старых backups согласует владелец.
В Goal внешние копии/расписания не создавались; сохранность вне хоста не заявлена.

## Мониторинг и границы готовности

Внешний HTTPS `/health` monitor и реальный alert email/Telegram требуют отдельного
адресата/провайдера/разрешения. Сейчас подтверждается только локальный TLS/HTTP
smoke; outbound monitoring/alerts не выполняются. Дополнительно нужны S3 privacy/
restore, worker age/DEAD/UNCONFIGURED, disk/certificate/backup-age и capacity probes.
Перед deployment необходимо CX-06 (trusted proxy/rate-limit invariants), firewall,
least-privilege DB/IAM roles, PostgreSQL/ARM incident review и security review.

Источники: [Docker multi-stage](https://docs.docker.com/build/building/multi-stage/),
[Caddy TLS](https://caddyserver.com/docs/caddyfile/directives/tls),
[Caddy proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy),
[OpenSSL CMS](https://docs.openssl.org/3.5/man1/openssl-cms/).
