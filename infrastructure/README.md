# Локальная инфраструктура

compose.yaml включает доверенную конфигурацию runner без создания параллельной БД.
Не запускать отдельный Compose project: runner владеет жизненным циклом и volumes.
Для просмотра: docker compose --project-name <runner-project> -f infrastructure/compose.yaml config.
Имя project брать из текущего runner; не запускать up вручную в автоматической сессии.
PostgreSQL 17: отдельные dev-db/test-db; storage: локальный MinIO из pinned source;
mail: Mailpit. Порты назначает runner на loopback; volumes dev-db/test-db/local-files
сохраняются. ENV предоставляет runner; .env.example содержит только placeholders.

API: npm run start -w services/api. ENV должен уже находиться в окружении;
сервер не читает runtime.env. DATABASE_URL используется сервером, TEST_DATABASE_URL —
тестами с явной проверкой localhost и /ustadesk_test. Никогда не направлять тесты на dev.
Миграции: DATABASE_URL="$TEST_DATABASE_URL" npm exec -w services/api -- prisma migrate deploy.
Никаких reset, удаления volumes или внешней отправки. S3/SMTP/JWT пока только ENV contracts.
