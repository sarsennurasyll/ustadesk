# UstaDesk — постоянные инструкции

Эти правила действуют во всём репозитории. Продукт описан в docs/PRODUCT_SPEC.md;
порядок разработки и обязательные проверки — в IMPLEMENTATION_PLAN.md.

- Название: UstaDesk. JavaScript/JSX, без TypeScript в исходниках приложения.
- Mobile: React Native, Expo Router, TanStack Query, Zustand, RHF, Zod, Axios,
  SecureStore, Camera, ImagePicker, Notifications. Backend: Node LTS, Express,
  PostgreSQL, Prisma, REST, Socket.IO, Argon2id, JWT access/refresh, Zod, Pino.
- Monorepo: apps/mobile, apps/customer-web, services/api, packages/shared,
  infrastructure, docs. Бизнес-логика по модулям, UI отдельно от API.
- Автоматический вызов реализует только переданную подзадачу NN-MM из 36 внутри
  прежних 9 этапов. Критерии, зависимости и проверки — .codex-progress/tasks.json.
  Сначала прочитай docs/DEVELOPMENT_CONTEXT.md и нужные строки docs/MODULE_MAP.md,
  проверь git status и относящийся к задаче diff (включая untracked). Затем читай
  текущую секцию плана, релевантную часть ТЗ и summary предыдущих dependency reports.
  PROGRESS/state определяют выполнение; техническая память не заменяет эти записи.
- Продолжай существующую работу; не пересоздавай проект поверх файлов, не делай
  git reset/clean, не удаляй историю, миграции, данные или чужие изменения.
- Работай только в корне этого репозитория. Кеши/временные файлы — в
  .codex-progress/cache и .codex-progress/tmp. Не изменяй настройки пользователя.
- Не редактируй .gitignore, auto-codex.sh, scripts/automation/**, .codex-progress/*.json,
  .codex-progress/*.yaml, .codex-progress/*.toml, .codex-progress/github/**, IMPLEMENTATION_PLAN.md, AGENTS.md, AUTOMATION_README.md,
  docs/PRODUCT_SPEC.md, тесты автоматизации, .codex-progress/runtime.env и состояние .codex-progress/stages/**,
  .codex-progress/tasks/** и .codex-progress/migration-backup/**.
  Также не изменяй .agents/skills/**, .codex-progress/skills-routing.json и
  docs/SKILLS_REGISTRY.md: это проверенная конфигурация, защищённая runner.
  Записи этапов и завершение в PROGRESS.md делает runner. Обнаруженный дефект
  автоматизации укажи в отчёте; не обходи проверки и не ослабляй тесты.
- Не запускай вложенные Codex, auto-codex.sh run или параллельные этапы.
- Только sandbox workspace-write; не проси расширить права и не отключай защиту.
  Если sandbox или инфраструктура блокируют работу — верни status=blocked.
- Локальные сервисы и DATABASE_URL/TEST_DATABASE_URL предоставляет runner.
  Не используй production URL; не выполняй migrate reset, db push --accept-data-loss,
  DROP/TRUNCATE, docker down -v, prune или изменение чужих контейнеров.
- Не используй DATABASE_URL/TEST_DATABASE_URL как shadow database: Prisma может
  пересоздать схему даже при migrate diff. Runner не предоставляет disposable
  shadow DB: --shadow-database-url и migrate dev запрещены. Для генерации SQL
  сравнивай предыдущую schema.prisma из Git и текущую через
  --from-schema-datamodel/--to-schema-datamodel без URL. Применение — migrate deploy.
  P3005/утрата migration history — blocked; baseline/resolve выполняет только
  явная maintenance-процедура после backup и доказанного совпадения схемы.
- Не делай git add/commit/push из сессии Codex. Только доверенный runner после всех
  gates выполняет commit и push в sarsennurasyll/ustadesk, ветка
  codex/ustadesk-development, с проверкой точного SHA на remote. main/master,
  force push, merge и изменение remote запрещены. Не изменяй Git-транзакции.
- Не делай другие публикации, релизы, production deployment, отправку писем,
  сообщений, push-уведомлений или загрузку кода/секретов во внешние сервисы.
  npm download разрешён для зависимостей; email — только локальный Mailpit;
  Expo push и WhatsApp — адаптеры с честным unconfigured, без внешней отправки.
- Каждый tenant-запрос проверяет organizationId и RBAC на сервере; клиентский
  organizationId не является доказательством доступа. Проверяй IDOR и сокеты.
- Склад, деньги и повторные запросы: транзакции, concurrency, idempotency.
  Деньги KZT — Decimal/целые минимальные единицы, без floating-point.
- Публичные ссылки случайные, ограниченные и отзывные; внутренние заметки скрыты.
  Не храни пароли разблокировки устройств. Не логируй пароли и токены.
- Реальные API и PostgreSQL; моки допустимы только для изолированных тестов
  внешних адаптеров. Seed — отдельный, явный, повторяемый и без реальных PII.
- Тесты обязаны проверять поведение. Не пропускай обязательные тесты, не меняй
  exit code на успешный, не подменяй JUnit/JSON отчёты текстом об успехе.
- Для каждой подзадачи добавь tests/tasks/task-NN-MM.test.js с минимум 4 содержательными
  assertions. Проверяй реальные функции/HTTP/DB, а не наличие строк или констант успеха.
  Не заменяй прежние tests/acceptance/stage-NN.test.js: полные gates этапа обязательны
  на NN-04, все предыдущие task suites выполняются повторно. С 09-02 критические
  dependency vulnerabilities блокируют runner через npm audit.
- На каждой подзадаче обновляй OpenAPI (с 01-02) и docs/stages/NN.md: изменения, команды,
  тесты, ограничения. Сохраняй ru/kk/en словари, светлую/тёмную тему и UI states.
- Недоступный внешний сервис: реализуй адаптер, локальный тест, инструкцию;
  не имитируй доставку или оплату. Kaspi пока только вручную отмеченный способ.
- Верни JSON по переданной схеме; completed только при выполнении критериев.
  Для подзадач stage=NN, task=NN-MM. Не выдавай весь этап за готовый после ранней подзадачи.
  Непроверенные emulator/device/production проверки явно укажи в limitations.

- В Git допустимы только исходники, тесты и безопасные шаблоны ENV. Не добавляй
  логи, сборки, .env, клиентские данные, дампы и локальные БД. Тестовые контакты
  генерируй синтетически, email — на example.test; пароль/секрет — явный placeholder.
  Не создавай .gitleaksignore, allowlist или обход проверки секретов.

- Commit создаёт только runner после проверки текущего результата. Subject из manifest:
  Conventional Commits, английские type(scope), конкретное русское описание. Если
  фактический результат не соответствует плановому subject, верни incomplete/blocked,
  а не выдумывай завершение. Runner хранит UstaDesk-Stage, UstaDesk-Task и уникальный
  UstaDesk-Transaction в теле commit, подтверждает SHA remote до следующего вызова.

- Используй только выбранные runner Skills из task packet; не загружай все навыки
  и references одновременно. Выбор не даёт дополнительных прав: ограничения runner
  и безопасные правила AGENTS.md сохраняют приоритет над Skill. Не устанавливай
  плагины, skills или библиотеки только потому, что пример из Skill их предлагает.
- Не меняй архитектуру без конкретной причины и проверки зависимостей. Не создавай
  дублирующие сервисы/модули, бессмысленные абстракции и не переписывай работающий код
  ради другого стиля. Сначала используй существующие зависимости и owning module.
- Перед изменением API проверь mobile/portal/shared contracts и tests/probe callers.
  Применённые к постоянным БД миграции не изменяй: добавляй новую additive migration.
  Архитектурное решение с причиной/альтернативой/последствиями запиши в docs/DECISIONS.md.
- При изменении технических фактов обнови только затронутые строки docs/MODULE_MAP.md,
  docs/architecture.md, docs/api-contract.md и краткий docs/DEVELOPMENT_CONTEXT.md.
  Планируемые файлы не называй реализованными; не копируй в память историю сообщений,
  полный PROGRESS, логи или secrets. Не добавляй зеркала этих документов с другим регистром.
- Читай выборочно через rg и ограниченные участки файла; не загружай node_modules,
  build/coverage/generated в контекст. Не повторяй длинный архитектурный текст в отчёте.
  Детерминированные проверки выполняет runner; подтвердить изменения реальными тестами
  обязательно. Финальный JSON краткий: результат, changed files, фактические checks,
  ограничения и следующий технический шаг, без длинного самоанализа.
