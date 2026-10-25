# UstaDesk — автоматическая локальная разработка на macOS

Подготовлена автоматизация, а не готовое приложение. Реальные этапы начнутся только
после команды `run`. После успешных gates каждой подзадачи runner автоматически
создаёт commit и отправляет его в разрешённую ветку GitHub. Скрипт на Bash 3.2 определяет корень по своему расположению;
Python 3 stdlib обеспечивает lock, process groups, timeouts и атомарное состояние.
Никаких сторонних Python библиотек не нужно. Запускать можно из любой папки.

## Перед первым ночным запуском

1. Установленный Codex CLI должен быть авторизован: `codex login status`.
   Если потребуется: `codex login`. Скрипт использует сохранённую авторизацию,
   `codex exec`, ограничение записи рабочей областью и approval-policy=never.
   В CLI 0.163.0 используется профиль ustadesk-automation на основе :workspace;
   для старого CLI сохраняется legacy workspace-write. Политика never запрещает
   запрос расширенных прав; при отказе sandbox выполнение остановится.
2. Нужны Git, GitHub CLI (`gh`), Gitleaks, Python 3.10+, npm, Node.js LTS 22/24 (рекомендуется 24), Docker
   Desktop с Docker Compose v2 и macOS `caffeinate`. Проверить:

   ```bash
   PATH="$(brew --prefix node@24)/bin:$PATH" /bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" doctor
   ```

3. При финальной проверке Node 24.22.1 уже доступен в `/opt/homebrew/opt/node@24/bin/node`,
   gh и Gitleaks установлены. Обычный PATH всё ещё выбирает старый Node 25.7.0,
   который не запускается из-за отсутствующей libsimdjson.30.dylib. Команда ниже
   явно выбирает исправный Node 24. Откройте Docker Desktop и проверьте `doctor`
   с тем же PATH; автоматизация не устанавливает системные инструменты.
   Если Node 24 ещё нет, через установленный Homebrew:

   ```bash
   brew install node@24
   export PATH="$(brew --prefix node@24)/bin:$PATH"
   open -a Docker
   ```

   Дождитесь статуса Docker Engine running. Если используете nvm/fnm, можно
   активировать установленный Node 24 через свой менеджер вместо Homebrew.
4. Оставьте MacBook подключённым к питанию, с открытой крышкой и стабильным
   интернетом. Runner использует `caffeinate -i`; закрытие крышки, logout или
   выключение Mac всё равно может прервать работу. Не редактируйте проект в другом
   Codex/редакторе во время запуска. Предусмотрите свободное место для контейнеров,
   node_modules, bundle и истории отчётов. Доступные квоты Codex ограничивают работу.

## Одна команда запуска

С уже установленным Node 24 через Homebrew и запущенным Docker Desktop:

```bash
PATH="$(brew --prefix node@24)/bin:$PATH" /bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" run
```

Если Node LTS уже активен в Terminal:

```bash
/bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" run
```

Оставьте Terminal открытым. `run` выполняет 36 подзадач внутри прежних девяти этапов
последовательно: отдельный `codex exec` на подзадачу, максимум три попытки на неё. Выбранная по умолчанию
модель Codex используется без жёстко прописанного имени. `--ignore-user-config`
исключает пользовательские MCP/профили и дополнительные writable roots из запуска;
сохранённая CLI-авторизация остаётся доступна. `--no-daemon` изолирует процесс
исполнения от фонового app-server. CLI должен поддерживать эти флаги; doctor
проверяет совместимость. Пользовательские execpolicy rules не отключаются.

## Проверка без разработки

```bash
/bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" dry-run
PATH="$(brew --prefix node@24)/bin:$PATH" /bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" doctor
```

`dry-run` только читает план/state, включая план GitHub-публикации: не вызывает Codex, не скачивает зависимости,
не запускает Docker, не пишет состояние этапов. `doctor` дополнительно выполняет
read-only CLI проверки версий, входа и доступности Docker; при проблеме exit 2.
Ни один из этих режимов не реализует приложение. Вызовы `run`, включая неудачный
preflight, сохраняют историю. Для `--dry-run` также есть алиас.

## Прогресс и логи

В другом окне Terminal:

```bash
/bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" status
```

Пути внутри проекта:

- `PROGRESS.md` — журнал событий этапов.
- `.codex-progress/stages/01.json` … `09.json` — агрегат этапов и старые записи.
- `.codex-progress/tasks/NN-MM.json` — отдельное atomic state каждой подзадачи.
- `.codex-progress/tasks.json` — 36 результатов, зависимости, критерии и проверки.
- `.codex-progress/runs/<run-id>/error.log` — причины остановок и ссылки на evidence.
- `.codex-progress/runs/<run-id>/runner.log` — действия pipeline и heartbeat.
- `stage-NN-MM-attempt-N/codex.log` — JSONL stdout + stderr, включая ошибки CLI.
- `stage-NN-MM-attempt-N/report.json` — структурированный финальный ответ Codex.
- `stage-NN-MM-attempt-N/exit.json` — настоящий exit code вызова.
- `stage-NN-MM-attempt-N/verification.log` и `verification/*.log` — проверки.
- `verification/*json` — настоящие Vitest отчёты, HTTP probe и результаты gates.
- `run-result.json`, `preflight.json` — итог запуска и состояние инструментов.
- `.codex-progress/LATEST` — абсолютный путь последнего запуска.

Чтобы следить за журналом (после старта):

```bash
cd "/Users/nurassyl/Documents/ChatGPT/projects"
tail -f "$(cat .codex-progress/LATEST)/runner.log"
```

Логи и runtime.env локальные, исключены из Git. Они могут содержать исходники,
синтетические данные и диагностические сведения — не публикуйте их автоматически.
Запуски используют --ephemeral: rollout сессии не сохраняется; полная история
результатов остаётся в .codex-progress/runs. Служебные файлы самого CLI
(авторизация/runtime) принадлежат пользовательскому Codex home, не приложению. Исходники автоматически отправляются только в разрешённую development ветку после gates.

## Безопасная остановка

Нажмите **Ctrl+C** в окне запуска, либо из другого окна:

```bash
/bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" stop
```

STOP привязан к run-id. Runner посылает SIGTERM только собственной группе
дочерних процессов, ждёт до 8 секунд, затем завершает оставшиеся дочерние процессы,
пишет interrupted и сохраняет файлы/отчёты. SIGTERM самому runner обрабатывается
так же. Не используйте `kill -9`: при принудительном убийстве preflight следующего
запуска всё равно сохранит результаты, но мгновенная checkpoint запись невозможна.
Lock через macOS `fcntl.flock` освобождается ядром при выходе/сбое — удалять его
вручную не требуется. Второй `run` не запускает параллельную разработку.

Контейнеры после остановки сохраняются для продолжения. Остановить только
собственные локальные сервисы, сохранив volumes:

```bash
/bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" services-stop
```

Не удаляйте runtime.env или Docker volumes: они хранят локальные ключи и данные.
Автоматизация не выполняет down -v, prune, reset или удаление пользовательских данных.

## Продолжение после остановки/ошибки

Запустите ту же команду `run`. Для завершённых подзадач проверяются сохранённые exit codes,
тестовые отчёты, артефакты и remote receipt без нового вызова Codex. Проверки будущих
функций не запускаются преждевременно. Если все 36 подзадач completed, выполняется
одна полная проверка этапа 09 и task suites без новой разработки.
Отсутствие доказательств, артефактов или подтверждённого GitHub commit останавливает pipeline с сохранением причины. Незавершённая подзадача получает прежние файлы,
журнал и предыдущие ошибки. Ничего не пересоздаётся с нуля.

Временные сетевые ошибки, 429/5xx и timeout: не больше двух повторов с паузой
15/30 секунд. Обычная ошибка тестов/incomplete: одна попытка исправления.
Ошибка auth/quota/permission, blocked, повреждение state или изменение verifiers
останавливают выполнение. Лимит попыток считается на запуск, общая история попыток
остаётся в state. Неисправленный обязательный тест запрещает следующую подзадачу.

Каждый Codex вызов ограничен 90 минутами, verification — 40 минутами. При необходимости:

```bash
./auto-codex.sh run --stage-timeout 7200 --verify-timeout 3600
```

Верхние границы: 6 часов на вызов Codex и 2 часа на verification. Бесконечных циклов
нет; все процессы, сетевые HTTP probes и тестовые команды ограничены временем.

## Что именно проверяется

Критерии закреплены в IMPLEMENTATION_PLAN.md, `.codex-progress/tasks.json` и прежнем `.codex-progress/stages.json`.
Runner проверяет настоящий exit code, форму JSON ответа и целостность своих
verifiers. На границе этапа (NN-04) отдельный процесс **в workspace-write sandbox**
выполняет весь прежний набор ниже; промежуточные task gates описаны далее:

1. Наличие ожидаемых исходников/модулей, lockfile, PostgreSQL schema, миграций и OpenAPI.
2. Prisma validate, additive migrations на отдельной test DB и Prisma generate.
3. ESLint, настоящие unit/integration/acceptance tests через установленный Vitest.
4. Ненулевое число passed assertions и минимумы каждого этапа; skipped/todo запрещены.
5. Expo Android export, с этапа 07 — сборку клиентского web.
6. Независимый HTTP probe: реальный API+БД, изоляция организаций, данные после рестарта,
   расчёт сметы, конкурентные резервы, повторные оплаты, public allowlist/revoke и PDF.

Простой ответ Codex «готово» или созданный им marker не завершает этап.
Перед проверками runner сравнивает SHA-256 собственных скриптов, критериев и state.
Сам Codex не вправе менять автоматизацию, план, verifiers или PROGRESS.md.

Проверки не гарантируют отсутствие всех дефектов: сгенерированные тесты требуют
review; экспорт JavaScript bundle не проверяет поведение на настоящем устройстве.
Финальный PILOT_CHECKLIST отделяет автоматические проверки от emulator/device,
визуальной проверки PDF, внешней доставки и production. Никакого обещания закончить
весь продукт ровно за одну ночь: зависимости, квоты и проваленные gates могут остановить run.

## Локальная инфраструктура и безопасность

Реальный `run` и отдельная команда `services-check` запускают PostgreSQL dev/test, MinIO и Mailpit из фиксированного
`.codex-progress/local-services.compose.yaml`. Имя compose project зависит от пути
репозитория; loopback-порты назначаются Docker автоматически, host mounts отсутствуют,
данные — в собственных named volumes. Случайные локальные ключи сохраняются с правами
0600 в `.codex-progress/runtime.env`. Нельзя подставлять production URL.

### Проверка сервисов без разработки

```bash
cd "/Users/nurassyl/Documents/ChatGPT/projects"
/bin/bash ./auto-codex.sh services-check
```

Команда берёт общий runner lock, собирает storage, запускает только собственный
Compose project и ждёт healthchecks. Затем выполняет read-only SQL с аутентификацией
в обеих PostgreSQL БД, проверяет HTTP readiness MinIO/Mailpit и SMTP NOOP без отправки
письма. Она не вызывает Codex/GitHub, не меняет task/stage state, PROGRESS или LATEST.
Результат `services-check.json` и логи находятся в напечатанном каталоге runs;
exit 0 означает успешные проверки, exit 2 — ошибку, exit 130 — безопасную остановку.
Контейнеры остаются доступными; для остановки используйте `services-stop` (volumes сохраняются).

Исправление сбоя 22.10.2026: в последнем `services.log` Docker Hub возвращал
`pull access denied for minio/minio` при загрузке закреплённого образа. Ошибка
возникала до готовности контейнеров. Публичный образ MinIO больше недоступен;
[Quay также сообщает об ошибках доступа](https://access.redhat.com/solutions/7148629),
поэтому замена только registry не используется. Storage теперь собирается локально
из [того же upstream release](https://github.com/minio/minio/releases/tag/RELEASE.2025-04-22T22-12-26Z),
commit `0d7408fc9969caf07de6a8c3a84f9fbb10a6739e`, через Go module proxy и checksum database.
Версия, `/data`, имя volume `local-files`, DB volumes, loopback binding и существующие
ключи сохранены. Рецепт — `scripts/automation/local-minio/Dockerfile`; build context
содержит только этот рецепт и `.dockerignore`, не runtime.env или данные проекта.
Это локальная сборка инфраструктуры, не разработка приложения и не публикация образа.

Первая сборка требует интернет и может занять несколько минут (до 30 минут на
попытку, компиляция ограничена двумя workers); повторные старты используют Docker cache.
При временном сетевом сбое сборки разрешены максимум три попытки с паузами 5 и
15 секунд. Первый лог — `services-build.log`, следующие —
`services-build-attempt-02.log` / `services-build-attempt-03.log`; exit codes и
результат каждой попытки — в `services-build-attempts.json` того же run. Первый
лог не перезаписывается. Ошибки `up --wait` остаются в `services.log`.
Несовпадение checksum, ошибки авторизации/прав, компиляции, неподходящей архитектуры
и общий timeout сборки не повторяются автоматически. Stop/SIGINT/SIGTERM прерывают
ожидание; после трёх сетевых ошибок runner останавливается до запуска задач.

В логе run `20261022-215311-eee979dd` оба базовых образа скачались, APK использовал
`aarch64`, затем загрузка ZIP MinIO с `proxy.golang.org` оборвалась: `unexpected EOF`.
Mac имеет архитектуру `arm64`; принудительный `linux/amd64` и эмуляция не нужны.
Go 1.24.2 соответствует [toolchain закреплённого MinIO](https://github.com/minio/minio/blob/RELEASE.2025-04-22T22-12-26Z/go.mod).
Для восстановления после обрыва Dockerfile использует выделенные
[BuildKit cache mounts](https://docs.docker.com/build/cache/optimize/#use-cache-mounts)
для модулей Go и результатов компиляции: уже скачанные зависимости сохраняются.
Go checksum database и TLS остаются включены; версия исходников не меняется.
Лицензия копируется из временного cache mount в слой сборки до завершения RUN.

Не удаляйте volumes/runtime.env и не останавливайте чужие процессы.
Порты назначаются динамически на `127.0.0.1`, поэтому фиксированные 5432/9000/8025
других проектов не используются. При недоступном Docker socket проверка останавливается;
запустите её из обычного Terminal с работающим Docker Desktop, сохраняя sandbox Codex.

Нужные переменные передаются дочерним процессам; runner не печатает их значения.
Для ручной локальной работы после первого успешного старта можно загрузить их:

```bash
cd "/Users/nurassyl/Documents/ChatGPT/projects"
set -a
source .codex-progress/runtime.env
set +a
```

Пакеты скачиваются из registry, модель Codex требует интернет, localhost нужен тестам,
поэтому network.enabled=true в permission profile (network_access=true в legacy workspace-write). Файловый sandbox остаётся включён:
дополнительные writable roots и общий /tmp отключены, TMPDIR/кеши находятся в проекте.
Исходники обрабатываются сервисом Codex в рамках обычной работы CLI. Запрет на публикацию
сохраняется для deploy/publish/других сторонних сервисов и реальных сообщений;
исключение — явно разрешённый GitHub push в sarsennurasyll/ustadesk development ветку;
это не обещание полной сетевой изоляции. Не храните production секреты в этом репозитории.

Независимые проверки запускаются через `codex sandbox`; если macOS запрещает запуск
sandbox, pipeline останавливается без выполнения проверок вне него. Запуск из обычного
Terminal может отличаться от уже ограниченной среды desktop-приложения.

SMTP — локальный Mailpit. Expo push/WhatsApp/external email без внешней отправки:
адаптеры и локальные тесты, честный unconfigured при отсутствии ключей.
Production deployment, другие публикации, store uploads и реальные платежи не входят
в разрешённую автоматизацию. Миграции выполняются только на выделенной local test DB;
dev migrations делает Codex только на предоставленной localhost dev DB.

## Проверка самой автоматизации

```bash
cd "/Users/nurassyl/Documents/ChatGPT/projects"
/bin/bash -n auto-codex.sh
python3 -B -m unittest discover -s scripts/automation -p 'test_*.py' -v
./auto-codex.sh dry-run
./auto-codex.sh status
```

Тесты runner используют временные репозитории и fake Codex/verifiers; они не вызывают
настоящую модель, не устанавливают пакеты и не поднимают Docker. Их результат — проверка
автоматизации, а не приложения, которое ещё не реализовано.

Основание параметров: [OpenAI non-interactive mode](https://developers.openai.com/codex/noninteractive/),
[configuration reference](https://developers.openai.com/codex/config-reference/) и `codex exec --help`
установленной версии. Небезопасные режимы не используются.


## Локальная подготовка миграции Git-авторства

Обычный runner не переписывает историю. Отдельная maintenance-команда
`scripts/automation/authorship_migration.py` готовит проверенный пакет совместимости
старых receipts с историей, где исправлены только author/committer. Она не делает
commit, push, force push, merge или переключение рабочей ветки. Выполнять её нужно
при остановленном runner; используется тот же advisory lock без очистки его файла.

Локальные `user.name` / `user.email` задают будущую identity; migration не меняет
Git-конфигурацию. Для UstaDesk владелец подтвердил `NURASSYL SARSEN` и
`sarsennurasyll@gmail.com`. Глобальную конфигурацию менять не требуется.

Подготовка из корня проекта, **без активации и без публикации**:

```bash
python3 -B scripts/automation/authorship_migration.py prepare \
  --candidate "$PWD/.codex-progress/tmp/git-authorship-20261024/prepared" \
  --output "$PWD/.codex-progress/tmp/git-authorship-20261024/runner-package" \
  --old-name noname --old-email noname@gmail.com \
  --new-name 'NURASSYL SARSEN' --new-email sarsennurasyll@gmail.com
python3 -B scripts/automation/authorship_migration.py status
```

Candidate должен быть отдельным чистым клоном внутри репозитория на разрешённой
ветке. У всех задач должны быть завершённые состояния и подтверждённые транзакции;
pending/running/blocked не мигрируются. Повторный `prepare` идемпотентен только
при неизменённых исходных HEAD/state/evidence и том же кандидате.

Проверяются реальные raw Git objects: полная взаимно однозначная карта old→new,
parents, каждый tree, сообщения, даты/часовые пояса и сохранение identity остальных
разработчиков. Допустима только указанная точная замена имени/email. Пакет содержит
original.bundle, карту и SHA-256 исходных JSON state/journals/evidence. Исходные
receipts, verified snapshots и Git transaction journals не редактируются.

После **отдельно разрешённой и выполненной** замены истории на GitHub и безопасного
перехода локальной ветки на исправленную историю выполняется:

```bash
python3 -B scripts/automation/authorship_migration.py activate \
  --package "$PWD/.codex-progress/tmp/git-authorship-20261024/runner-package"
```

Это не команда публикации: она проверит совпадение разрешённой remote branch,
локальной/удалённой истории с новым anchor и отсутствие смешения двух историй.
Исходные objects сохраняются под новым локальным archival ref; существующие refs
не перемещаются. Проверенный пакет копируется в защищённый
`.codex-progress/github/history-migrations/packages/<sha256>/`, затем последним
атомарно записывается active.json. Повтор после прерывания безопасен. Не меняйте
active.json или журналы вручную и не удаляйте архив/package после активации.

При действующей attestation runner проверяет исходную evidence и разрешает старый
receipt в новый SHA **только в памяти**, после чего требует принадлежность SHA
реальной remote history. Код модели, secret/history scans, тесты и публикационные
проверки остаются обязательными. Изменение связанных файлов/карты, неверный режим
или история останавливают работу. Без attestation действует прежний механизм.
Финальная cumulative regression обычного `run` сохраняется.

Откат требует отдельного согласованного возвращения **обеих** веток к исходной
истории. После этого `rollback --package <тот же путь>` переключит только локальный
режим attestation на original, сохранив package/archive/receipts. Сам инструмент
историю не откатывает и публикацию не выполняет. Поддерживается одна миграция;
повторное переписывание поверх неё требует отдельной проверки, а не замены пакета.

Перед реальной публикацией необходимо также сохранить проверенный maintenance-код:
подготовленный 39-commit candidate содержит прежний tree, без этих новых файлов.
Нельзя потерять текущий diff при переключении истории. Этот переход и публикация
оформляются отдельным согласованным действием; `run` сейчас не является командой
переписывания авторства. Наличие успешных локальных тестов не подтверждает GitHub
Actions: CI на GitHub проверяется отдельно после разрешённой публикации.

## GitHub: подключение и первая авторизация

Разрешённый репозиторий: https://github.com/sarsennurasyll/ustadesk .
Единственная ветка публикации: `codex/ustadesk-development`.
`origin` уже подключён к `https://github.com/sarsennurasyll/ustadesk.git`; локальный
unborn HEAD переведён на указанную ветку без изменения рабочих файлов. Настоящих
commit/push во время доработки и тестирования интеграции не выполнялось.

На этом Mac при подготовке интеграции `gh` и `gitleaks` отсутствуют. Один раз в Terminal:

```bash
brew install gh gitleaks
gh auth login --hostname github.com --git-protocol https --web
gh auth setup-git --hostname github.com
gh auth status --hostname github.com
```

Вход через браузер; не отправляйте токены в чат. `gh auth setup-git` настраивает Git
для использования авторизации CLI; это отдельная команда пользователя. Runner не
перезаписывает глобальные настройки Git и не сохраняет токены в репозиторий.
Автор commit берётся из имеющихся `git config user.name` и `user.email`; runner их
не меняет. Если они отсутствуют, задайте реальные значения локально в проекте.

Проверка подключения без commit/push и без запуска приложения:

```bash
/bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" github-check
```

Она проверяет единственный fetch/push URL, отсутствие URL rewrites/mirror, наличие
инструментов, авторизацию и право push. При другом origin runner останавливается,
не подменяет его. Если origin отсутствует и конфликтующих origin-настроек нет,
настоящий `run` подключит именно указанный URL. SSH URL этого же репозитория тоже
допустим; несколько push URL и другие репозитории запрещены.

При `run` создаётся/выбирается development ветка. Если существующая ветка требует
переключения при грязном worktree, есть Git conflict/rebase/merge, пользовательские
staged изменения, активные Git hooks/filters или несовместимая remote история,
runner остановится, сохранив данные. Он не отключает hooks, не делает reset/clean,
merge/rebase, force push и не переписывает чужую историю. Если remote непустой,
а локальная история отсутствует, сначала согласуйте истории вручную.

## Публикация и восстановление Git-транзакции

Порядок одной подзадачи:

1. Успешный `codex exec`, проверка отчёта и целостности verifiers.
2. Соответствующие независимые task gates, накопленная регрессия, обязательные tests/build/probes.
   На NN-04 — весь неизменённый набор gates родительского этапа.
3. Снимок исходников до/после gates должен совпасть; только PROGRESS.md дополняется runner.
4. `verified`: результат подзадачи проверен, но публикация ещё не завершена.
5. Git diff/check, встроенная проверка путей/секретов/данных и обязательный Gitleaks.
6. Durable intent с base/tree/snapshot/transaction-id; Conventional Commit с конкретным русским описанием результата.
7. Push строго `SHA:refs/heads/codex/ustadesk-development`, без tags и force.
8. Независимый `git ls-remote` должен вернуть именно этот SHA. Только затем `completed`.

Commit создаётся через отдельный Git index. Существующие пользовательские staged
изменения не поглощаются. После commit синхронизируется только index через read-tree;
рабочие файлы не заменяются. Новый initial commit включает безопасные файлы ранее
созданной автоматизации вместе с результатом подзадачи 01-01. Никакого bootstrap push
до успешных gates подзадачи 01-01 не происходит.

Локальная запись `.codex-progress/github/NN-MM.json` (прежде NN.json) содержит intent, commit SHA,
статус prepared/committed/pushed и remote confirmation. Она записывается атомарно,
исключена из Git и защищена от изменения сессиями Codex. Commit содержит уникальный
trailer `UstaDesk-Transaction`; это позволяет найти уже созданный commit, если процесс
прервался до записи его SHA в journal. Если ответ push потерян, remote сначала
проверяется — повторный commit не создаётся. Паузы при временном Git-сбое ограничены:
не более трёх сетевых попыток за один вызов, затем остановка.

При сбое публикации подзадача становится `sync_pending`; локальный commit остаётся. На следующем
`run` сначала восстанавливаются эти публикации, **до Docker/Node/Codex разработки**.
Повторные обязательные тесты для неизменного уже проверенного commit не нужны:
проверяются сохранённые exit codes/reports/snapshot, затем выполняется повторная
security-проверка и remote confirmation. При движении/конфликте ветки без участия
runner — остановка для ручного согласования, без повторного commit и без merge.
Если ещё нет локального commit и после проверки исправлены исходники, незавершённый
intent архивируется локально без удаления файлов, а текущий этап проходит gates
заново. При уже созданном commit сначала отправляется именно он.
Если прерывание было после подтверждения remote, но до completed state, тот же
commit подтверждается снова и этап завершается. Уже completed SHA должен оставаться
в remote history при следующем запуске.

### Восстановление после исправления валидатора до первого commit

Если подзадача уже `verified`/`sync_pending`, но security scan остановился до записи
intent/commit, изменение automation тоже меняет snapshot. Обычный `run` теперь
останавливается с инструкцией повторить gates, сохраняя `sync_pending`, вместо
повторного запуска разработки. Для такого случая предусмотрена отдельная команда:

```bash
cd "/Users/nurassyl/Documents/ChatGPT/projects"
PATH="/opt/homebrew/opt/node@24/bin:$PATH" python3 -B scripts/automation/reverify_pending.py --task 01-03
```

Она использует общий lock и настоящий sandbox, проверяет исходные report/exit code,
затем повторяет все независимые gates текущей подзадачи (включая накопленные suites).
Ранее запущенные локальные сервисы должны быть доступны через runtime.env.
Модель, следующие задачи, commit и push не запускаются. Только после успешных gates,
повторной проверки reports и неизменности исходников runner записывает новый snapshot
и evidence; статус остаётся `sync_pending`, счётчик вызовов Codex не увеличивается.
Старые evidence остаются на диске, LATEST не заменяется. При отказе sandbox/тестов
исходное состояние и transaction journal сохраняются.

Команда откажется работать при наличии intent/commit этой подзадачи или движении HEAD
от подтверждённой dependency: для таких случаев сохраняется прежнее восстановление
неизменяемого commit. Не удаляйте journal и не правьте SHA/snapshot вручную.
После успешной перепроверки обычный `run` сможет продолжить публикацию; security scan,
Gitleaks, Git history scan и подтверждение remote SHA выполняются по прежним правилам.

Исправленное ложное срабатывание 01-03: четыре поля `deprecated` зависимостей
`glob@7.2.3` содержат публичный контакт сопровождающего. Это стандартные
[npm metadata](https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json/#packages),
а не клиентская база. Узкое исключение касается только email-эвристики: исходный
текст уведомления сверяется по SHA-256, dependency должна иметь имя `glob` и точный
URL архива на `registry.npmjs.org`. Изменённый текст, другой источник, другие поля,
повтор контакта вне этого уведомления и другие JSON-файлы по-прежнему проверяются.
Весь исходный lockfile проходит проверки секретов/телефонов/идентификаторов,
Gitleaks и сканирование непубликованной Git history. Никаких исключений файла целиком
или изменений конфигурации Gitleaks не добавлено.

### Повтор gates после ложного SQL-блокирования 02-01

SQL-verifier разбирает токены PostgreSQL, пропуская комментарии (включая вложенные),
строковые литералы и quoted identifiers. `ON DELETE RESTRICT` / `ON DELETE NO ACTION`
разрешены только как действие FK в CREATE/ALTER TABLE с REFERENCES. Реальные
DELETE/DROP/TRUNCATE остаются запрещены, в том числе после безопасного DDL и в CTE.
Другие ON DELETE действия не получают исключение. Процедурный/dynamic SQL, psql
meta-commands и изменение интерпретации строк требуют ручного рассмотрения;
строковые тела DO/функций не могут скрыть запрещённые команды. Это консервативный
предварительный gate, а не замена PostgreSQL/Prisma validation.

Процедурный SQL не разрешается общим правилом. После maintenance-review полного
файла `202610230014_payments/migration.sql` verifier закрепляет его точные bytes
SHA-256 `64eb84b46e4f6ef1df62aa68a05d2675c9e9f7bd544d88fdf9fb8fa64f5f151d`.
Review: только новые таблицы Payment/Refund/RepairDiscount, индексы, restrictive
FK и CHECK; функция без SECURITY DEFINER/dynamic SQL/записей всегда выбрасывает
23514. Три BEFORE UPDATE OR DELETE triggers запрещают изменение ledger.
Любая правка файла, даже пробел, требует нового review и блокирует gates;
остальные миграции проходят прежний SQL-анализ. Pin защищён как часть verifier,
не записывается агентом задачи в report/state. PostgreSQL regression проверяет
UPDATE и DELETE каждой из трёх таблиц и неизменность записей после отказа.
Это не заменяет остальные gates, Gitleaks, snapshot и Git recovery.
Основание: [лексические правила PostgreSQL](https://www.postgresql.org/docs/17/sql-syntax-lexical.html)
и [действия внешних ключей](https://www.postgresql.org/docs/17/ddl-constraints.html#DDL-CONSTRAINTS-FK).

Для существующей реализации, чей исходный report стал `blocked` из-за дефекта
verifier, разрешена явная перепроверка без модели, commit, push и следующих задач:

```bash
PATH="/opt/homebrew/opt/node@24/bin:$PATH" python3 -B scripts/automation/reverify_pending.py --task 02-01
```

Нужны доступные ранее запущенные локальные сервисы из runtime.env. Команда требует
подлинный исходный blocked report, exit code Codex 0, подтверждённые dependencies,
отсутствие publication intent/commit и полный успешный независимый прогон текущего
кода. Она сохраняет исходный report **со статусом blocked** и exit.json; не выдаёт
новый результат модели за старый. Только после настоящих gates создаётся recovery
receipt с хэшами report/result и snapshot. Его SHA-256 записывает runner в защищённое
task state. При восстановлении проверяются эта привязка, snapshot и все обычные
task/unit/integration/full-stage reports. Без этого blocked report не принимается
как завершение. Ошибка sandbox/тестов сохраняет прежний blocked state; journal
не переписывается. Старые evidence остаются на диске.

После успешной перепроверки статус станет `sync_pending`, и обычный `auto-codex.sh run`
сначала опубликует проверенную 02-01, а затем продолжит план. Сама команда перепроверки
не запускает разработку 02-02 и не публикует код.

### P3005 после ошибочного использования test DB как shadow database

`prisma migrate diff --from-migrations ... --shadow-database-url ...` может
пересоздать схему указанной shadow DB. DATABASE_URL и TEST_DATABASE_URL никогда
нельзя передавать туда: эти базы сохраняют данные и migration history.
Runner не предоставляет disposable shadow DB; автоматическим агентам запрещены
`--shadow-database-url` и `migrate dev`. SQL можно генерировать без подключения:
`migrate diff --from-schema-datamodel <предыдущая schema.prisma из Git в tmp>`
`--to-schema-datamodel services/api/prisma/schema.prisma --script`.

P3005 не разрешается автоматически через reset или слепой baseline. При maintenance
сначала сохраните проверяемый pg_dump в игнорируемом `.codex-progress/cache`, затем
сравните текущую схему с историческими SQL в отдельной новой reference DB.
Проверьте неизменность SQL относительно подтверждённого Git commit. Только при
полном структурном совпадении допустим явный `migrate resolve --applied` для
доказанно существующих миграций, затем обычный additive `migrate deploy`.
После этого сверяются checksums истории и контрольные суммы существующих строк.
Несовпадение схемы блокирует восстановление; задача остаётся blocked до реальных
gates. Reference DB, backup и исходные reports сохраняются; журналы Git не меняются.

### Git diff exit 2 перед публикацией

`git diff --cached --check` сообщает whitespace-ошибки в **stdout**. Runner сохраняет
безопасные заголовки диагностики (путь/строка/тип) в `github/whitespace-review.json`,
не записывая содержимое проблемных строк. Поэтому вместо пустого `git failed (exit 2)`
будет видна конкретная причина остановки.

Для файлов `services/api/prisma/migrations/<migration>/migration.sql` разрешена
только диагностика `new blank line at EOF`: удаление такой строки из уже применённой
миграции изменило бы её Prisma checksum. Runner не редактирует файл и не меняет
проверенный Git blob. Сначала выполняется обычный diff check всего index; исключение
применяется лишь когда **все** найденные ошибки — такие EOF-строки в миграциях. Затем
повторно проверяются остальные whitespace-правила с command-scoped
`core.whitespace=-blank-at-eof`, без записи Git config.
Trailing whitespace, space-before-tab и EOF-ошибки других файлов остаются блокирующими.
Исключение отражается в diff review; SQL-verifier, секреты, Gitleaks и history scan
выполняются полностью.

После изменения automation повторите `reverify_pending.py --task 02-01` перед `run`.
Если исходный report всё ещё blocked после прежнего успешного восстановления,
runner сохраняет его и выпускает новую привязку настоящих gates к новому snapshot.
Предыдущие reports/receipts и history сохраняются; ручной правки journal не требуется.

`PROGRESS.md` дополняется после remote confirmation, поэтому последняя локальная
строка журнала может попасть уже в следующий subtask commit. Машинное completed
состояние и публикационные receipts остаются локальными; они не отправляются.
Не удаляйте `.codex-progress/github/`, особенно при `sync_pending`.

## Что запрещается отправлять

Проверяется не только последний diff: сканируются Git blobs каждого нового commit,
который ещё не вошёл в remote ветку. Секрет в старом commit блокирует push, даже
если его уже удалили в текущей версии. Исправление такой истории требует отдельного
ручного решения; runner её не переписывает.

Публикация блокируется для `.env`, ключей/credential config, runtime state, логов,
баз/дампов, CSV/TSV с клиентскими данными, PDF документов, архивов/сборок, uploads,
node_modules и непроверенных бинарных файлов. Миграции SQL допустимы только в Prisma
migrations; тестовые контакты — синтетические, email на example.test/example.com.
В `.env.example` допустимы только placeholders. Дополнительно ищутся известные
форматы API tokens/private keys, literal passwords, телефоны/персональные идентификаторы
и точные значения локальных runtime secrets. Значения в ошибках редактируются.
Бинарные исходные image/font assets ограничены типом, сигнатурой и папкой assets.
Deploy/publish workflow требует отдельного разрешения; обычный GitHub Actions CI
может автоматически выполняться после разрешённого push.

Gitleaks работает с защищённой конфигурацией `.codex-progress/gitleaks.toml`,
расширяющей встроенные правила; `gitleaks:allow` комментарии игнорируются,
ignore-файл задан защищённым пустым `.codex-progress/gitleaks.empty`. Репозиторные
`.gitleaksignore` и обходы запрещены. Из отчёта сохраняются только rule/file/line;
тексты находок и значения секретов удаляются из диагностического отчёта.
Ни отсутствие high-entropy строки, ни scanner не доказывают отсутствие произвольных
персональных сведений: не помещайте реальные клиентские выгрузки в исходники.
При неоднозначной находке runner останавливается, а не ослабляет проверку.

Подробности каждой Git-команды (exit code и редактированный stderr), безопасная
сводка diff и scanner результаты сохраняются в run logs и локальном GitHub journal.
Тексты Git blobs, tokens и вывод gh auth в журнал не копируются.

## Тесты интеграции GitHub

Общая команда тестирования прежняя:

```bash
python3 -B -m unittest discover -s scripts/automation -p 'test_*.py' -v
```

Исходные 28 проверок сохранены. Новые тесты создают временные локальные рабочие
репозитории и bare mock remotes внутри `.codex-progress/automation-tests`.
Настоящие GitHub/gh/Gitleaks/model вызовы в них не выполняются; внешний Gitleaks
адаптер замокан, встроенный scanner работает на настоящих Git blobs. Проверяются
реальные commit/push/remote SHA, упавшие тесты, отказы mock remote, аварии на границах
intent/commit/push/confirmation, отсутствие дубликатов, конфликты, missing auth,
запрет main/master, секрет в неопубликованном предке и сохранность user index.

Основание crash recovery: [Git commit](https://git-scm.com/docs/git-commit) и
[Git push/refspec](https://git-scm.com/docs/git-push). Обновлённый runner не ослабляет
существующий workspace-write sandbox и независимые проверки приложения.

Параметры scanner сверены с [официальным Gitleaks README](https://github.com/gitleaks/gitleaks).

## Подзадачи, проверки и Conventional Commits

Версия 2 сохраняет 9 этапов и выполняет **36 подзадач** (по 4 на этап). Полный
список с результатом, зависимостями, критериями, артефактами и обязательными checks —
в IMPLEMENTATION_PLAN.md; машинный источник — `.codex-progress/tasks.json`.
Состояния NN-MM, попытки, Codex JSON (stage=NN, task=NN-MM), verification и GitHub
transaction хранятся отдельно для каждой подзадачи. Старый entrypoint и supervision
остались; task layer использует прежний Pipeline и GitHubSync.

Цикл каждой подзадачи: Codex exit 0 + completed report → контроль защищённых файлов →
артефакты → обязательные проверки/тесты → неизменность проверенного source snapshot →
secret/diff/history scan → commit → push → подтверждение SHA → completed → следующая.
Исходные полные gates этапа неизменно выполняются на NN-04; между границами заново
проверяются полные gates всех уже завершённых этапов и накопленные task suites.
При неуспехе допускается прежняя ограниченная попытка исправления текущей задачи;
следующая никогда не начинается. После исчерпания попыток сохраняется причина и error.log.

Проверки нарастают по готовности модулей:

- 01-01: безопасные артефакты workspace/документации, lockfile, ESLint, реальные unit и task tests.
- С 01-02: Prisma validate/generate, additive migrate deploy только test DB,
  integration tests, независимый HTTP probe и OpenAPI.
- С 01-03: настоящий Expo Android export. С 07-03: Vite build.
- Каждая подзадача: все предыдущие `tests/tasks/task-NN-MM.test.js`, минимум 4
  passed assertions на каждую suite, ни одного skipped/todo/pending. Унаследованные
  этапы используют свои подтверждённые stage suites, искусственно создавать task suites для них не нужно.
- На NN-04: прежние stage artifacts, cumulative acceptance minimum, HTTP/DB probe,
  Prisma, lint, unit/integration, Expo и web build. С 09-02: `npm audit --audit-level=critical`.

Commit subject уникален в manifest и соответствует проверенному функциональному
результату. Тип и scope по-английски, описание по-русски. Runner откажется создавать
новый task commit, если изменился только PROGRESS.md. Тело содержит стабильные IDs:

```text
feat(customers): добавлено управление клиентами мастерской

UstaDesk-Stage: 03
UstaDesk-Task: 03-01
UstaDesk-Transaction: <уникальный идентификатор транзакции>
```

Пример будущей истории (иллюстрация, эти commits сейчас не создавались):

```text
feat(auth): добавлена регистрация владельца мастерской и вход
feat(sessions): добавлены отзыв сессий и восстановление доступа
feat(roles): реализованы приглашения сотрудников и права организаций
feat(auth-ui): добавлены защищённые экраны входа и управления сотрудниками
feat(customers): добавлено управление клиентами мастерской
```

## Восстановление и старые состояния

Повторный запуск — та же команда `run`. Сначала восстанавливается публикация уже
проверенного commit, затем проверяются completed evidence и remote receipts;
подтверждённые подзадачи Codex повторно не исполняет. Незавершённая подзадача получает
сохранённые файлы и путь предыдущей попытки. Ошибка после commit или push не создаёт
новый commit: transaction UUID, tree и parent позволяют восстановить тот же SHA.
Запись агрегата этапа восстанавливается из completed дочерних записей.

Исходные файлы `.codex-progress/stages/*.json` не удаляются. Перед переносом runner
атомарно сохраняет их в `.codex-progress/migration-backup/stages/`. Старые
verified/sync_pending сначала завершают старую Git-транзакцию. Старый completed
переносится в четыре inherited completed только после проверки настоящих отчётов,
exit code, артефактов, тестов и remote receipt. Их commit не переписывается и не
дублируется. Pending/running/failed/interrupted сохраняют существующие исходники и
предыдущие отчёты; новая первая незавершённая подзадача продолжает их.
Неизвестный/повреждённый state блокирует запуск, не сбрасывается молча.
Потеря исторического отчёта опубликованной задачи также блокирует запуск, но не
сбрасывает её completed: повторная разработка и дублирующий commit не начинаются.
Даже при повреждённом state runner сохраняет ошибку и освобождает lock.

`status` показывает текущий этап и подзадачу, завершённые/оставшиеся из 36, состояние
последнего запуска, последний успешный SHA, статус push, причину остановки и error.log.
При потере процесса без финальной записи (например SIGKILL) отсутствие активного
lock превращает last run=running в диагностическое interrupted. Безопасная остановка
прежняя: Ctrl+C или `auto-codex.sh stop`. Локальные state, backups и логи не публикуются.

Проверить всю систему без разработки/настоящего GitHub push:

```bash
cd "/Users/nurassyl/Documents/ChatGPT/projects"
bash -n auto-codex.sh
python3 -B -m unittest discover -s scripts/automation -p 'test_*.py' -v
/bin/bash ./auto-codex.sh dry-run
/bin/bash ./auto-codex.sh status
```

Тесты используют только временные рабочие репозитории и bare mock remotes. Они
проверяют migration/recovery, 36 последовательных вызовов, независимые gates,
Conventional Commit subject/trailers, ошибки тестов/push, отсутствие повторных commit,
конфликты, авторизацию и запреты main/master. Codex, Docker и настоящий GitHub в них не запускаются.

## Проектные Agent Skills и техническая память

Установлены восемь оригинальных локальных навыков в `.agents/skills/`; новый plugin,
MCP, hook или dependency не добавлялся. Реестр источников, лицензий, отклонённых
кандидатов и областей применения: `docs/SKILLS_REGISTRY.md`.

Runner выбирает 2–4 Skills по ID подзадачи из защищённого
`.codex-progress/skills-routing.json`. Каждый новый `codex exec` получает явные
`$ustadesk-*` и пути выбранных SKILL.md. Тела остальных навыков и references в prompt
не вставляются; описание всех восьми присутствует только в обычном discovery-каталоге.
Дополнительных вызовов модели для planning/review не добавлено. GitHubSync,
36-task recovery, sandbox, Docker и прежние gates сохранены.

Короткий пакет каждой задачи указывает на:

- `docs/DEVELOPMENT_CONTEXT.md` — устойчивый технический контекст, без копии state.
- `docs/MODULE_MAP.md` — владельцы, пути и связи с явным planned/implemented.
- `docs/DECISIONS.md` — принятые ADR, причины, альтернативы, последствия.
- `docs/architecture.md` и `docs/api-contract.md` — канонические имена из прежнего плана.
- Текущие criteria и пути evidence зависимостей; они не требуют памяти предыдущего чата.

Сначала модель читает краткий контекст/строки карты и связанный Git diff, затем
текущую секцию плана и нужные source files. PRODUCT_SPEC, прошлые отчёты и references
читаются выборочно. После задачи меняется только затронутая техническая информация;
PROGRESS/state по-прежнему пишет runner. Память не подтверждает выполнение функции.

Просмотреть выбор без запуска разработки:

```bash
/bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" skills
/bin/bash "/Users/nurassyl/Documents/ChatGPT/projects/auto-codex.sh" skills --task 02-01
```

`--task` разрешён только для просмотра Skills, он не запускает отдельный этап и
не меняет порядок задач. `dry-run` теперь также показывает Skills всех 36 подзадач.
`doctor` проверяет локальную конфигурацию, число файлов, references и полноту routing.

Для повторной фактической проверки discovery установленным CLI, без платного turn:

```bash
cd "/Users/nurassyl/Documents/ChatGPT/projects"
python3 -B scripts/automation/check_skills_discovery.py --label manual
```

Helper вызывает только initialize/initialized/skills/list у отдельного
`codex --no-daemon app-server`. Он не создаёт thread/turn, не делает `codex exec`,
не читает auth/config для модели и не меняет глобальную SQLite: временный CODEX_HOME
расположен внутри ignored automation-tests. Проверяется именно repository discovery;
подключённые глобальные plugins этим изолированным тестом не воспроизводятся.
CLI app-server protocol экспериментальный: при несовместимом обновлении helper
остановится с ошибкой, не начнёт разработку и не ослабит sandbox.

Формат и discovery — локальные доказательства; использование процедур самой
моделью подтвердится при будущем разрешённом run. Платный model smoke test сейчас
не запускался. Новые codex exec стартуют свежими процессами и увидят Skills; если
текущий desktop selector не обновился, открыть новую сессию или перезапустить Codex.

Skills, refs, routing и реестр защищены от изменений ночной моделью; project Skills
с исполняемыми/неучтёнными файлами блокируются. Для нового Skill потребуется отдельно
проверить исходники, добавить его в доверенный список/маршрутизацию и повторить тесты.
Ограничения runner имеют приоритет; Skills не могут разрешить push из сессии, install,
смену стека, удаление данных, новые writable roots или внешнюю отправку.


## Исправление sandbox preflight для Codex CLI 0.163.0

В этой версии `codex sandbox --help` показывает обязательный
`--permission-profile <NAME>`. Прежний вызов передавал лишь legacy настройки
sandbox_mode/sandbox_workspace_write: они не заполняют обязательный CLI аргумент,
поэтому команда завершалась до запуска проверки с exit 2. `codex exec` при этом
ещё показывает старый `--sandbox`, что и скрывало несовместимость в doctor.

Runner определяет интерфейс по фактическому help. Для нового CLI sandbox preflight
и независимый verifier используют:

```text
codex sandbox --permission-profile ustadesk-automation --include-managed-config --cd <repo> -c <profile-config> -- <command>
```

`ustadesk-automation` наследует встроенный `:workspace`, включая read-only
`.git/.agents/.codex/.aws`. Встроенный профиль сам по себе разрешает системные tmp,
поэтому для сохранения прежних ограничений runner задаёт `:slash_tmp=read` и
`:tmpdir=read`, явно оставляя `.codex-progress/tmp` внутри workspace доступным
для записи. Дополнительных workspace roots нет. Network enabled сохранён для
npm и локальных PostgreSQL/S3/Mailpit; новые сетевые права не добавлялись.

Основной `codex exec` выбирает **тот же** профиль через CLI config override
`default_permissions="ustadesk-automation"`; `--sandbox` и legacy sandbox_mode/
sandbox_workspace_write в этой ветке не передаются. Ни глобальный config, ни
execpolicy rules не изменяются. `--ignore-user-config`, `--ephemeral` и
approval-policy=never сохранены. Старый CLI с macos subcommand или прежним native
интерфейсом продолжает использовать старые безопасные параметры.

Проверка остаётся реальной: внутри выбранного sandbox выполняются `/usr/bin/true`
и zsh heredoc с `set -eu`; любой отказ останавливает runner до Docker services
и вызовов модели. Shell-диагностика сохраняется в `sandbox-shell.log`.
Ошибки запуска не превращаются в успешный exit и не обходятся host execution.

zsh использует `TMPPREFIX` (по умолчанию `/tmp/zsh`), а не только `TMPDIR`.
Runner принудительно задаёт `TMPPREFIX=<repo>/.codex-progress/tmp/zsh` и передаёт
его через фильтр окружения Codex exec и verifier. Изменение одного TMPDIR не
устраняло `can't create temp file for here document: operation not permitted`.
Общий `/tmp` остаётся закрыт для записи; профиль и writable roots не расширяются.
Основание: [документация zsh о TMPPREFIX](https://zsh.sourceforge.io/Doc/Release/Parameters.html#Parameters-Used-By-The-Shell).

Отдельная проверка запуска и изоляции, **без разработки, модели, Docker и push**:

```bash
PATH="$(brew --prefix node@24)/bin:$PATH" python3 -B "/Users/nurassyl/Documents/ChatGPT/projects/scripts/automation/check_sandbox.py"
```

Helper использует тот же builder команд, что runner. После реального preflight
он проверяет запись в проектный TMPDIR и отказ записи в собственную контрольную
папку вне репозитория. До sandbox host подтверждает, что контрольная папка доступна
для записи: отсутствие каталога или обычная ошибка доступа не считаются успехом.
Если вне проекта запись проходит, проверка завершается ошибкой. Результат и логи
сохраняются отдельно в `.codex-progress/automation-tests/sandbox-check-<id>/`;
state задач, LATEST и публикационные транзакции не меняются.

В среде этой сессии Codex исправленная команда прошла parsing/config resolution,
но macOS отклонила повторное применение Seatbelt: `sandbox_apply: Operation not permitted`
(exit 71). Это отличается от исходной ошибки обязательного аргумента. Проверка
изоляции здесь отмечена **blocked**, а не passed: дочерняя программа не запускалась.
Права не расширялись. Выполните helper из обычного Terminal; если и там отказ,
сохраните его log и не запускайте разработку с обходом sandbox.

Для запуска ночного runner только после успешной проверки изоляции:

```bash
export PATH="$(brew --prefix node@24)/bin:$PATH"
cd "/Users/nurassyl/Documents/ChatGPT/projects"
python3 -B scripts/automation/check_sandbox.py && /bin/bash ./auto-codex.sh run
```

Источник модели разрешений: [официальная документация Permissions](https://learn.chatgpt.com/docs/permissions).
