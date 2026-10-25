# UstaDesk — постоянные инструкции

Эти правила действуют во всём репозитории. Работа ведётся во встроенном Goal Mode.
Актуальные задачи: docs/product/ROADMAP.md и TASK_STATUS.md; решения —
PRODUCT_DECISIONS.md, дизайн — DESIGN_SYSTEM.md, прогресс — DEVELOPMENT_LOG.md.
Полный источник направления: docs/product/UstaDesk_Product_Strategy_UX_UI_Master_Report.md.
Приоритет: актуальные указания владельца/безопасность → текущие product docs и
подтверждённые решения → технические контракты/ADR → Master Report/CX → архивные
планы. [H]/[R] требуют проверки. A.0 пункты8–10 Master Report о runner/commit и
переносе CX в tasks.json устарели. docs/PRODUCT_SPEC.md и прежние36 задач — baseline.

- Название: UstaDesk. JavaScript/JSX, без TypeScript в исходниках приложения.
- Mobile: React Native, Expo Router, TanStack Query, Zustand, RHF, Zod, Axios,
  SecureStore, Camera, ImagePicker, Notifications. Backend: Node LTS, Express,
  PostgreSQL, Prisma, REST, Socket.IO, Argon2id, JWT access/refresh, Zod, Pino.
- Monorepo: apps/mobile, apps/customer-web, services/api, packages/shared,
  infrastructure, docs. Бизнес-логика по модулям, UI отдельно от API.
- Выбирай следующую CX-задачу по приоритету и выполненным зависимостям, не создавай
  новую очередь runner. Сначала docs/DEVELOPMENT_CONTEXT.md, нужные MODULE_MAP rows,
  git status/diff (включая untracked), карточка CX и связанные решения. Existing
  код/тесты проверяй до повторной реализации. TASK_STATUS владеет CX статусом;
  VERIFIED только после всех acceptance checks, с evidence и commit SHA.
- Продолжай существующую работу; не пересоздавай проект поверх файлов, не делай
  git reset/clean, не удаляй историю, миграции, данные или чужие изменения.
- Работай только в корне этого репозитория. Новые caches/tmp/evidence — в .local/,
  private ENV — вне Git. Legacy evidence сохранены в .local/archive/legacy-runner/;
  не публикуй runtime/logs/credentials или архивы.
- Старый Codex CLI runner выведен из эксплуатации; вложенные Codex и
  параллельные этапы не запускать. Детерминированные gates — scripts/quality,
  локальные сервисы — scripts/dev/local.py (docs/development.md).
  Private backup и исторические evidence сохранены; не запускать архивный loop.
  Не переписывай исторические receipts/journals ради успешного статуса.
- Только sandbox workspace-write; не проси расширить права и не отключай защиту.
  Если sandbox или инфраструктура блокируют работу — верни status=blocked.
- Локальные сервисы и private ENV проверяй по dev-инструкции; TEST_DATABASE_URL
  должен указывать на dedicated isolated loopback test DB.
  Не используй production URL; не выполняй migrate reset, db push --accept-data-loss,
  DROP/TRUNCATE, docker down -v, prune или изменение чужих контейнеров.
- Не используй DATABASE_URL/TEST_DATABASE_URL как shadow database: Prisma может
  пересоздать схему даже при migrate diff. Локальная среда не предоставляет disposable
  shadow DB: --shadow-database-url и migrate dev запрещены. Для генерации SQL
  сравнивай предыдущую schema.prisma из Git и текущую через
  --from-schema-datamodel/--to-schema-datamodel без URL. Применение — migrate deploy.
  P3005/утрата migration history — blocked; baseline/resolve выполняет только
  явная maintenance-процедура после backup и доказанного совпадения схемы.
- После проверенной логической задачи обычный commit/push разрешён только в
  sarsennurasyll/ustadesk, codex/ustadesk-development. Подтверди origin, branch,
  author/committer NURASSYL SARSEN <sarsennurasyll@gmail.com>, diff, секреты и tests;
  затем exact SHA remote. main/master, force push, merge, изменение remote и
  history rewrite запрещены без отдельного разрешения.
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
- Для каждой CX-задачи нужны поведенческие regressions, а не string/constant
  checks. Прежние tests/tasks и tests/acceptance сохраняются как regression
  baseline; не заменяй их фиктивными success reports. Critical dependency
  vulnerabilities блокируют публикацию через npm audit. UI требует реального
  поведения компонентов/рендеров, export не заменяет visual/device proof.
- Обновляй TASK_STATUS/DEVELOPMENT_LOG, релевантные product/technical docs и
  OpenAPI при изменении API. Сохраняй ru/kk/en, обе темы и UI states.
- Недоступный внешний сервис: реализуй адаптер, локальный тест, инструкцию;
  не имитируй доставку или оплату. Kaspi пока только вручную отмеченный способ.
- Итог краткий: результат, changed files, реальные checks, ограничения и следующий
  шаг. Для CX: PENDING/IN_PROGRESS/VERIFIED/BLOCKED/DEFERRED; не называй весь Goal
  готовым после одной задачи. Непроверенные visual/emulator/device/production
  проверки указывай явно; бизнес-гипотезы и внешние разрешения не выдумывай.

- В Git допустимы только исходники, тесты и безопасные шаблоны ENV. Не добавляй
  логи, сборки, .env, клиентские данные, дампы и локальные БД. Тестовые контакты
  генерируй синтетически, email — на example.test; пароль/секрет — явный placeholder.
  Не создавай .gitleaksignore, allowlist или обход проверки секретов.

- Commit: Conventional Commits с English type(scope) и конкретным русским
  описанием реальных проверенных изменений. CX ID/evidence указывай в body и
  TASK_STATUS после выполнения; legacy transaction trailers не создавай заново.
- Выбирай только релевантные текущей задаче Skills и references; не загружай все
  одновременно. Skill не расширяет права. Не устанавливай plugins/skills/
  библиотеки только потому, что пример это предлагает.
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
  Подтвердить изменения реальными тестами обязательно. Финальный JSON краткий:
  результат, changed files, фактические checks,
  ограничения и следующий технический шаг, без длинного самоанализа.
