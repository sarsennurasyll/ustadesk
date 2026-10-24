# UstaDesk — OpenAPI и dependency peer hygiene

Дата: 24.10.2026. Второй небольшой блок: AUD-013 и AUD-012.
Основание — audit commit `227f16ade84cdce891e1d779a9868d8ffeb6f1f7` и рабочее
дерево с первым блоком исправлений. Исторический аудит и REMEDIATION_01 сохранены;
изменения по-прежнему локальные, без commit/push и без запуска ночного runner.

## AUD-013 — URL в документации

Причина: три paths в docs/openapi.json не содержали `/api/v1`, хотя Express
монтирует public/repair routers под этим prefix. Действующие portal/mobile callers
уже использовали правильные URL. Исправлены только документированные ключи:

- `/api/v1/public/tracking/{token}/portal`;
- `/api/v1/public/tracking/{token}/portal/{kind}/{fileId}`;
- `/api/v1/repairs/{id}/portal-files/{kind}/{fileId}`.

Из docs/api-contract.md убраны устаревшие утверждения, что portal UI и остальные
бизнес-модули ещё не реализованы. API routes, RBAC, capability policy и клиентские
callers в этом блоке не менялись.

Новый tests/integration/openapi-contract.test.js сравнивает реальные mounted
Express method/path pairs с OpenAPI, учитывая server base path. Результат:
**88/88 operations**, без отсутствующих/лишних/повторяющихся операций.
Дополнительно URL берутся из самого OpenAPI и вызываются через настоящий Express:
сохранённый заказ виден в portal; файл приватен до opt-in, anonymous/foreign staff
не публикуют его, owner публикует, JPEG читается из S3, отзыв capability закрывает
download. Это проверка method/path и выбранного поведения, не полная валидация
всех response/request JSON Schema.

## AUD-012 — конфликт optional AJV peer

Исходное npm ls завершалось ELSPROBLEMS: @hookform/resolvers 5.9.2 объявляет
optional peer AJV ^8.12.0, а resolver видел root AJV 6.15.0 от ESLint.
Версия/range/optional сверены по установленному package metadata. [Документация npm
peerDependenciesMeta](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#peerdependenciesmeta)
описывает optional peers; приложение продолжает использовать [официальный Zod
adapter](https://github.com/react-hook-form/resolvers#zod).

В apps/mobile/package.json добавлен dev dependency `ajv: ^8.20.0` и обновлён npm
lockfile. У resolver теперь локальный AJV 8.20.0; ESLint остаётся на AJV 6.15.0.
Добавлены четыре lock entries: AJV и три его зависимости. Версии прежних пакетов
не обновлялись; несколько devOptional metadata стали dev после устранения
неправильной peer-связи. Нет global overrides, force, legacy-peer-deps или смены
Zod adapter. AJV не импортируется в UI. Решение: ADR-037.

Пять новых tests/unit/mobile-form-contract.test.js проверяют фактическое module
resolution и реальные RHF createFormControl + zodResolver: нормализацию регистрации,
ошибки login и исправление полей, customer phone, device customer UUID. Это
исполнение controller/resolver в Node, не React Native rendering/interaction.

## Проверки и воспроизводимость

| Проверка | Фактический результат |
|---|---|
| Новые тесты до исправления | 4 passed / 4 failed, exit 1. Падали route parity, documented portal 404 вместо 200, documented publish 404 вместо 401, AJV 6 вместо 8. |
| Новые тесты после исправления | 8/8 passed, 0 pending, exit 0. |
| Полный набор проекта | **373/373 passed, 0 failed, 0 pending**, exit 0, 58.8 s. Включает предыдущий блок, cumulative task/stage suites, реальные PostgreSQL/S3. |
| Чистая установка | Полноценный npm ci в новой workspace копии, exit 0, 16.2 s. Lifecycle scripts включены; Prisma postinstall generation явно отложена и затем выполнена отдельной командой успешно. Не dry-run и не установка поверх прежнего node_modules. |
| Чистое дерево | npm ls --all exit 0; Prisma generate exit 0; те же 8 новых тестов exit 0; lint exit 0. 227 исходных файлов/config/lock/OpenAPI совпадают с рабочим деревом. |
| Android export / portal build из чистой установки | Оба exit 0, 18.3 / 1.3 s. Expo Hermes export; результаты только в ignored tmp. |
| Lint рабочего дерева | exit 0, max-warnings=0. |
| Secrets / syntax / diff | Gitleaks: 419 source/audit files, 0 findings, exit 0 с прежней конфигурацией и без новых исключений; bash -n и git diff --check — exit 0. OpenAPI JSON валиден. |
| Полный npm audit после изменения | exit **1**, 11 записей: 8 high, 3 moderate, 0 critical. AUD-011 остаётся открытым, риск не принят и не скрыт. |
| Защищённые tracked files | 54/54 совпадают с baseline, включая прежнее содержимое PROGRESS.md; Git HEAD прежний. |

Команды: `npm ls --all --json`; `npm test -- --maxWorkers=2`;
`npm test -- tests/unit/mobile-form-contract.test.js tests/integration/openapi-contract.test.js`;
`npm run lint`; `npm run export:android -w apps/mobile -- --output-dir <workspace-tmp>`;
`npm run build -w apps/customer-web -- --outDir <workspace-tmp>`.
Для чистой проверки все workspace sources/manifests/lockfile копировались в новый
подкаталог workspace tmp, затем выполнялись npm ci, generation и те же проверки.
Разрешение AJV 8/6 проверяется внутри этой копии, без использования прежних модулей.

Приватные журналы: `.codex-progress/tmp/remediation-02-20261024/`:
regression-before/after.json, full-tests.json, clean-ci-result.json, clean-checks.json,
build-checks.json, npm-ls-before/after.json, audit-result.json, integrity.json.
Это тестовые журналы, не Git artifacts и не runner success receipts.

## Ограничения

- Как в первом блоке, полный SMTP flow проверен с отдельным настоящим Mailpit
  v1.24.2/default flags, только loopback, без внешней отправки. Исходный Mailpit
  и его данные не перезапускались/не исправлялись; прежний GREETING_TIMEOUT
  описан в REMEDIATION_01 и остаётся отдельным инфраструктурным вопросом.
- Native/device/emulator, clean EAS/standalone build и production в этом блоке
  не проверялись. Node RHF contracts и Android export не подменяют UI smoke test.
- Новых миграций/изменений API в этом блоке нет. Миграция AttachmentDeletion из
  первого блока всё ещё требует штатного применения перед обновлением основной API.
- Защищённый runner, Git journals, 36 task states, Skills и Docker Compose не
  редактировались; Git commit/push и публикация не выполнялись. 188 automation
  tests прошли в первом блоке; повторный их запуск в этом блоке не требовался.
- Остальные findings остаются в первоначальном плане. Следующий отдельный блок —
  совместимое устранение dependency security findings AUD-011; затем mobile UX.
  Полное независимое повторное обследование и формальное закрытие новым reviewed
  commit SHA ещё не выполнены.
