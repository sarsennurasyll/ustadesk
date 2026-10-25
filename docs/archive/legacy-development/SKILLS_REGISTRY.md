# UstaDesk — реестр и аудит Agent Skills

Дата: 2026-10-22. Codex CLI **0.163.0**, запуск через исправный Node **24.22.1**.
Приложение не реализуется этой настройкой. Глобальные Skills/config/plugins/auth не изменялись.

## Результат аудита существующей установки

Системные Skills (5): `imagegen`, `openai-docs`, `review-agent`, `skill-creator`,
`skill-installer` в `~/.codex/skills/.system/`. Пользовательские (6): `create-rule`,
`create-skill`, `create-subagent`, `migrate-to-skills`, `shell`, `update-cursor-settings`
в `~/.agents/skills/`. Проектных Skills до настройки не было. Создание Skills уже
покрывается system skill-creator, поэтому ещё один skill authoring tool не устанавливается.

В глобальном config включены плагины codex-app-tools, browser, unified-computer-use,
code-review, visualize, computer-use, documents, pdf, spreadsheets, presentations,
template-creator. В доступной app-среде также есть plugin-management, Notion,
Sites и Work Pets; каталог подтвердил установленный GitHub и Notion. Кеш содержит
несколько версий и шаблоны: cached не означает enabled/discovered в отдельном CLI.
Plugin skill examples включают documents, pdf, spreadsheets/excel-live-control,
presentations, template-creator, visualize, четыре Notion workflow, Sites/remix,
Pets/create/update и шаблоны документов. Полный кеш-инвентарь: 38 SKILL.md,
`.codex-progress/automation-tests/skills-cached-inventory.json`; это не список
активных навыков CLI. Их не копируем в проект и не отключаем глобально.

Runner уже обеспечивает planning (9/36), последовательность, retries, сохранение
state/evidence, bounded supervision, GitHub transactions и независимые gates.
AGENTS уже задаёт стек, tenant/RBAC, точные деньги, local-only операции и отсутствие
фиктивных API. Это не требует установки отдельного generic planning/memory/Git skill.

`--ignore-user-config` отключает чтение config.toml, не сканирование repository Skills.
Это проверено по help установленного CLI; фактическое discovery проверяется локальным
`skills/list` через app-server, без thread/start или turn/start и без `codex exec`.
Для аудита используется отдельный CODEX_HOME внутри ignored automation-tests: глобальная
SQLite/config/auth не открываются для записи. Аудит config обнаружил model=gpt-6.1-sol,
reasoning=high, MCP node_repl и три project entries; проектного .codex/config.toml нет.
Эти параметры не менялись; runner по-прежнему игнорирует user config. Такой режим намеренно не воспроизводит
подключённые глобальные плагины; проверяется repo discovery и отсутствие parse errors.

## Проектные Skills

Источник всех восьми: локальная оригинальная разработка для этого репозитория с
использованием официального system skill-creator; версия **1.0.0**. Внешний код
не копировался. Собственность/лицензия проекта этим документом не меняется.
Доверие: проверенные project instructions, не доказательство корректности продукта.
Разрешения: только имеющиеся read/workspace-write; никакого MCP, hooks, install,
своих executable scripts, внешней отправки или дополнительных writable roots.

| Имя | Назначение / активация | Установка | Этапы |
|---|---|---|---|
| `ustadesk-context` | Resume one UstaDesk subtask across independent Codex sessions; reconstruct minimal context and maintain concise technical memory. Use at task start and when recording durable decisions. | `.agents/skills/ustadesk-context/SKILL.md` | 01,02,03,04,05,06,07,08,09 |
| `ustadesk-architecture` | Design or change UstaDesk module boundaries, shared contracts and cross-module flows; assess refactors against accepted decisions. Use for architectural work, not routine isolated endpoint changes. | `.agents/skills/ustadesk-architecture/SKILL.md` | 01,07,09 |
| `ustadesk-backend` | Implement or debug UstaDesk JavaScript Express modules, REST contracts, background workers and local adapters. Use for server behavior and API design; migration design belongs to ustadesk-database. | `.agents/skills/ustadesk-backend/SKILL.md` | 01,02,03,04,05,06,07,08 |
| `ustadesk-mobile` | Implement or debug UstaDesk React Native Expo screens, routing, forms, auth bootstrap and reconnect behavior in JavaScript/JSX. Does not cover EAS deployment or the Vite customer portal. | `.agents/skills/ustadesk-mobile/SKILL.md` | 01,02,03,04,05,08 |
| `ustadesk-database` | Design and verify UstaDesk PostgreSQL/Prisma relations, additive migrations and transactional invariants. Use when changing schema, constraints, queries or stock/payment consistency. | `.agents/skills/ustadesk-database/SKILL.md` | 01,02,03,04,05,06,08,09 |
| `ustadesk-security` | Review or implement UstaDesk authentication, role policy, tenant isolation, public links, file ACL and socket authorization. Use on trust boundaries or an explicitly scoped security review. | `.agents/skills/ustadesk-security/SKILL.md` | 02,04,05,07,08,09 |
| `ustadesk-testing` | Verify, debug and review a UstaDesk subtask with focused behavioral tests and existing cumulative gates; maintain local-only GitHub CI. Use on bug fixes, regressions, cross-module checks and review. | `.agents/skills/ustadesk-testing/SKILL.md` | 01,02,03,04,05,06,07,08,09 |
| `ustadesk-performance` | Measure and improve UstaDesk PostgreSQL query or React Native interaction performance without changing tenant, money or inventory semantics. Use for a demonstrated bottleneck, not speculative optimization. | `.agents/skills/ustadesk-performance/SKILL.md` | 09 |

Каждый skill отвечает за одну процедуру. Контекст включает task-local planning и
техническую документацию; backend — JavaScript/Express/API; database — PostgreSQL,
Prisma и migrations; security — auth/RBAC/multi-tenant; testing — behavioral tests,
scoped review/debugging и CI. Остальные — границы архитектуры, Expo и измеряемая
оптимизация. Отдельные Skills для каждого из 17 ключевых слов не нужны.

Маршрутизация: `.codex-progress/skills-routing.json`, все 36 ID, 2–4 навыка на задачу.
Например 01-01: context+architecture+testing; 01-03: context+mobile+testing;
02-01: context+backend+security+database; 06-02: context+backend+database+testing;
09-03: context+performance+database+testing. Полная схема видна через `skills --task NN-MM`.
Runtime guard защищает сами Skills, refs, routing и этот реестр. Skills не дают
права ослаблять runner, менять gates, делать commit/push или запускать другие агенты.

## Проверенные кандидаты и решения

Актуальный официальный каталог: [openai/plugins](https://github.com/openai/plugins),
снимок `0722921d5542fc593105c27bd52630babd8b8c2a` (проверены README, marketplace,
plugin manifests и выбранные SKILL.md). [openai/skills README](https://github.com/openai/skills)
помечает старый каталог deprecated; новые установки из него не делались.

| Кандидат / источник | Версия, лицензия, содержимое и разрешения | Решение |
|---|---|---|
| Expo: expo-router, expo-data-fetching; [expo/skills](https://github.com/expo/skills) | Source commit `0d035556e37737de83199d8e623641bad7a7cced`; router 1.0.1, data-fetching 1.0.0, MIT (LICENSE прочитан). SKILL.md прочитаны полностью. Формат skills совместим концептуально, но source содержит дополнительный frontmatter version и TS-only примеры. Выбранные entrypoints без собственных executable scripts; bundle имеет scripts, MCP и EAS workflows. Router требует .tsx/tsconfig, networking предпочитает отказ от Axios; обе инструкции предлагают внешнюю feedback CLI. Router около 1.8k, networking около 3.4k условных tokens при chars/4, без refs | Не устанавливать текущие версии: конфликт с JavaScript/Axios, лишние внешние действия и scope. Локальный mobile skill сохраняет выбранный стек. Не объявлять весь Expo bundle небезопасным: он подходит для другого workflow |
| Superpowers: using-superpowers; [obra/superpowers](https://github.com/obra/superpowers) / official catalog mirror | MIT, лицензия прочитана; SKILL.md из mirror commit выше. Требует активации перед любым действием, cascaded process skills; bundle содержит scripts и subagent/worktree/branch workflows. Есть поддержка Codex, но не проверялся запуск. Entry instructions около 0.8k условных tokens плюс каскад/refs | Не устанавливать: дублирование уже принятого плана/runner, широкий trigger и иной процесс согласований/делегирования |
| Codex Security: security-diff-scan; [official plugin](https://github.com/openai/plugins/tree/main/plugins/codex-security), upstream openai/codex-security | Plugin 0.1.32, Proprietary по прочитанному manifest; SKILL.md прочитан. Требует scan context, preflight helpers, MCP/tool workflow и несколько дополнительных Skills; в bundle 46 paths scripts/MCP. Entry около 1.5k условных tokens, сверх него refs/helpers/model review | Отложен как отдельный security audit после появления приложения. Для ночного local-only runner новые сервисы/разрешения не требуются; existing scanner/gates сохраняются |
| Deprecated curated planning / Git / security copies из openai/skills | Legacy installer всё ещё знает этот каталог; новый README направляет к Plugins | Не устанавливать дубликаты. Система уже содержит skill-creator/review-agent, runner сам ведёт planning/Git |

Точное число tokens зависит от tokenizer; оценки выше — приблизительный объём
прочитанных entrypoints, не измерение billing и не лимит всей сессии. Непроверенные
установочные scripts не скачивались/не выполнялись; удалённые инструкции изучались
как данные, не как команды к исполнению. Лицензии не дают дополнительных permissions.

## Постоянная память и экономия контекста

`docs/architecture.md` и `docs/api-contract.md` — существующие целевые имена в плане;
они использованы вместо конфликтующих uppercase/duplicate файлов на macOS.
`docs/DECISIONS.md` хранит принятые ADR и причины, `docs/MODULE_MAP.md` — владельцев,
пути/связи и явное planned/implemented, `docs/DEVELOPMENT_CONTEXT.md` — компактное
основание продолжения. PROGRESS/state остаются единственным источником выполнения.
Модель обновляет только реально изменённые факты; память не копирует task history.

Prompt каждого вызова содержит IDs/criteria, явные $skill-name с путями и короткий
context packet. Он не вставляет тела восьми Skills, references, весь план или
предыдущую переписку. Сначала карта/короткий контекст/diff, затем текущая секция
плана и нужные файлы; все прежние gates при этом остаются обязательными.

Размер новых entrypoints (символы / приблизительные tokens=chars/4):

- ustadesk-context: 1527 / ~382.
- ustadesk-architecture: 1335 / ~334.
- ustadesk-backend: 1525 / ~382.
- ustadesk-mobile: 1620 / ~405.
- ustadesk-database: 1457 / ~365.
- ustadesk-security: 1431 / ~358.
- ustadesk-testing: 1757 / ~440.
- ustadesk-performance: 1384 / ~346.

Каталог name+description всех восьми: 1685 символов (~422 tokens). Это metadata для discovery; тела загружаются по выбору, references — по необходимости.

## Проверка и границы доказательств

Локальные тесты: формат/ссылки/отсутствие executables, routing 36 задач, domain-specific
selection, независимые context packet processes, защита Skills, safety flags,
совместимость dry-run, исходная automation suite и mock Git publication. Реальный
CLI discovery проверяется через initialize + skills/list с forceReload в двух
независимых процессах. Это доказывает обнаружение текущим CLI, а не правильность
поведения модели. Платный model turn и разработка приложения не запускаются;
фактическое следование модели Skills оценивается при будущем разрешённом run.
Результат: **101/101 automation tests** (85 прежних + 16 Skills/context tests),
Bash/Python syntax, dry-run 36 задач без изменения state, **8/8** Skills в каждом
из двух независимых CLI discovery процессов, installed Gitleaks **0 findings**.
Hash сравнение с предыдущим отчётом подтвердило неизменность Docker compose,
manifest 9/36, verify.py, verify_tasks.py и probe.py. Реального GitHub push нет.
Результаты: `.codex-progress/automation-tests/skills-summary.json`,
`skills-discovery-session-one.json`, `skills-discovery-session-two.json`,
`skills-gitleaks.json`, `skills-dry-run.log`, `skills-unittest.log`.

System quick_validate.py требует отсутствующий PyYAML. Дополнительную зависимость
ради этого не ставили: формат проверен собственным строгим parser двухполей
и фактическим parser текущего CLI с zero errors. Это не заменяет behavioral eval модели.

[Официальные Build skills](https://learn.chatgpt.com/docs/build-skills) описывают
repo `.agents/skills`, progressive disclosure и explicit invocation. Перезапуск
для каждого нового codex exec не нужен: это новый процесс. Текущий desktop chat
может сохранить прежний список; при отсутствии навыков в selector откройте новую
сессию или перезапустите Codex. [Plugins](https://learn.chatgpt.com/docs/plugins)
имеют другой lifecycle; новых plugin installs здесь нет. Глобальные настройки
не менялись, поэтому перезапуск ради config не требуется.
