# UstaDesk — локальная разработка и проверки

Работа планируется во встроенном Goal Mode по [Roadmap](product/ROADMAP.md) и
[TASK_STATUS](product/TASK_STATUS.md). Старый автономный Codex runner удалён.
Следующие команды только управляют локальными сервисами и проверяют код;
они не запускают модель, очередь задач, commit/push или deployment.

## macOS

Нужны Node24 LTS, npm, Python3, Git, Docker Engine с Compose и PostgreSQL17
clients (`pg_dump`/`pg_restore`). Для проверки публикации нужны Gitleaks и GitHub CLI.
При Homebrew:

```bash
cd /Users/nurassyl/Documents/ChatGPT/projects
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/opt/libpq/bin:$PATH"
python3 -B scripts/dev/local.py start
python3 -B scripts/dev/local.py check
python3 -B scripts/dev/local.py exec -- python3 -B scripts/quality/check.py
```

`start` явно собирает pinned MinIO, затем запускает Compose с ожиданием healthchecks.
Только временные сетевые ошибки сборки повторяются: максимум3 попытки, паузы5/15s;
checksum/auth/platform/compiler errors останавливают запуск. Все попытки сохраняются.
`check` проверяет уже запущенные сервисы без build/up: authenticated read-only SQL,
MinIO/Mailpit HTTP readiness и SMTP NOOP без письма. Ctrl-C безопасно прерывает
команду; сервисы и volumes остаются. Логи — `.local/services/<run>/`.

`infrastructure/compose.yaml` — единственная активная Compose-конфигурация.
Сохранена прежняя формула project name `ustadesk-auto-<hash absolute checkout>`
(для этого checkout `ustadesk-auto-45829ea919`) ради существующих volumes
`dev-db`, `test-db`, `local-files`. Новый путь build context не меняет их имён.
Не запускайте Compose с другим project name и не копируйте private ENV между
несвязанными проектами. При перемещении checkout сначала проверьте старое имя
проекта/volumes и доступ; автоматически переносить или удалять данные нельзя.
Порты случайные, только127.0.0.1; никаких host filesystem mounts.

`.local/runtime.env` создаётся с mode0600, значения никогда не печатаются.
При миграции существующего checkout он скопирован byte-for-byte из старого
private runtime, поэтому пароли сохранены. Оригинал оставлен в частном архиве.
`local.py exec -- <команда>` передаёт ENV напрямую дочернему процессу без shell
`source`, сохраняет project-local caches/tmp и запрещает внешние уведомления.
Секреты, архивы, test DB, логи и build outputs не входят в Git.

## Gates

```bash
python3 -B scripts/quality/check.py --static
python3 -B -m unittest discover -s scripts/quality -p 'test_*.py'
python3 -B scripts/dev/local.py exec -- npm run lint
python3 -B scripts/dev/local.py exec -- npm test
python3 -B scripts/dev/local.py exec -- python3 -B scripts/quality/check.py
```

`--static`: только SQL migration policy, Skills validation и Python regressions.
Полная проверка дополнительно требует dedicated loopback `/ustadesk_test`, запускает
Prisma validate/generate, lint, все app unit/integration/task/acceptance suites,
проверяет реальные Vitest assertions (baseline743, без failed/skipped/todo),
запускает файлы последовательно (`--maxWorkers=1`) для локального DDL/CPU budget;
явные multi-connection concurrency tests и прежние timeout/query bounds сохранены.
Дополнительно проверяются сохранение36 task и9 stage suites с прежними minimum counts, critical npm audit,
Android export, portal build и независимый HTTP/DB probe.
Для каждого Vitest run и probe создаётся новая additive test schema; прежние
схемы/данные не очищаются. Restore drill использует отдельную новую тестовую БД.
Evidence: `.local/quality/<run>/result.json`, реальные JSON reports и logs.
Ошибка любого обязательного шага останавливает проверку; нет фиктивного receipt.
Успешный export не доказывает native/visual/device или production readiness.
Optional Expo MCP converter проверяется отдельно offline, без start/connect:
`node tests/compat/expo-mcp-schema.mjs <installed-fixture/package.json>`.
Для добавления этой проверки к полным gates передайте `check.py --mcp-package
<путь к @expo/mcp-tunnel/package.json>`; fixture устанавливается отдельно в
.local/tmp, не становится зависимостью приложения. Без fixture этот optional
adapter не объявляется проверенным. Прежний сценарий сохранён в REMEDIATION_16.

## Проверенная публикация

Обычные commit/push делает инженерная сессия после проверок и разрешения владельца;
никакого автоматического publisher/journal или нового runner нет.
Ветка — `codex/ustadesk-development`, origin — `sarsennurasyll/ustadesk`.
Author/committer — `NURASSYL SARSEN <sarsennurasyll@gmail.com>`.

После review и явного staging только нужных файлов:

```bash
python3 -B scripts/quality/source_policy.py
```

Проверка сама не меняет index/refs: branch/origin/identity/conflicts/hooks/filters,
whitespace, точные staged blobs, secrets/PII, новые исторические blobs после
подтверждённого remote SHA, Gitleaks всего index snapshot и всей Git history.
Для offline проверки можно передать `--base <подтверждённый полный SHA>`.
Gitleaks обязателен, inline allow comments и сторонний ignore не действуют.
`.env`, private runtime/evidence, дампы, локальные БД, сборки/логи блокируются.
Exact pinned glob npm notice обработан только email-эвристикой; lockfile целиком
продолжает проходить все secret/phone/runtime/Gitleaks проверки.

После обычного push сравниваются локальный HEAD и точный `git ls-remote` SHA.
Не использовать main/master, force/merge, историю с заменами, массовый staging
или непроверенные команды из архивной документации.

## История и восстановление

См. [архив прежних36 задач и runner](archive/legacy-development/README.md).
Исторические журналы нужны для аудита; они больше не управляют разработкой.
