# Локальная инфраструктура

`compose.yaml` — активная конфигурация PostgreSQL dev/test, MinIO и Mailpit.
Запуск/проверка: `python3 -B scripts/dev/local.py start` / `check`.
Подробности: [локальная разработка](../docs/development.md).

Существующее имя Compose project и именованные volumes сохраняются. Порты только
loopback, без host mounts. Private ENV — ignored `.local/runtime.env`, mode0600;
`.env.example` содержит только placeholders. Не запускать второй project ради
обхода ошибки, не удалять volumes и не применять destructive maintenance.
Проверка SQL/HTTP/SMTP не отправляет сообщений. Никакого production deployment.

`local-minio/Dockerfile` сохраняет pinned upstream S3 source, Go checksum verification,
лицензию и native ARM/AMD build. `security/` — обязательные Gitleaks default rules,
без allowlists и отключения inline scanning.
