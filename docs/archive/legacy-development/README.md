# Архив первоначальной разработки UstaDesk

Эти документы описывают прежние9 этапов/36 задач и выведенный из эксплуатации
Codex CLI runner. Команды запуска и публикации в них исторические — не выполнять.
Актуальные правила: корневой AGENTS.md, docs/product и docs/development.md.

Сохранены без сокращения: IMPLEMENTATION_PLAN.md, PROGRESS.md (включая ранее
не закоммиченные2 строки журнала), AUTOMATION_README.md и исходный SKILLS_REGISTRY.md.
Реальные итоги модулей также находятся в docs/stages/01–09.md, MODULE_MAP,
architecture, api-contract, DECISIONS и docs/audit. Tests/tasks и tests/acceptance
все сохранены и входят в текущие regression gates. Применённые миграции неизменны.

Перед retirement проверены Git bundle и private source/state tar archive2113 файлов.
Локальное расположение: `.local/archive/legacy-runner/.codex-progress/tmp/goal-migration-20261025/`:

- `legacy-runner-source-state.tar.gz`, SHA256
  `81e9adfa6eabf9fb66f61823733aafdfd71508a4acc12d5c017f3cc9b95b739e`;
- `archive-manifest.json` — hash каждого member; все повторно прочитаны/сверены;
- `history-before-retirement.bundle` — `git bundle verify` успешен;
- `dependency-graph.json` — аудит Python imports до удаления.

Архив и ENV имеют mode0600, каталог0700; они приватные и НЕ публикуются.
2034 исходных runner-state/evidence/Git records повторно сверены с исходными hashes.
Private `.codex-progress` атомарно перенесён целиком в
`.local/archive/legacy-runner/.codex-progress/`. Все вложенные относительные пути
и bytes прежние; старому пути `.codex-progress/X` соответствует
`.local/archive/legacy-runner/.codex-progress/X`. Полный архив ignored и пассивен;
старые locks/queues/transactions больше не находятся в активном корне проекта.
Никакие original receipts, snapshots, migration attestation и Git history не переписаны.
Bytecode старого runner перенесён в ignored `.local/archive/legacy-runner-bytecode`.

Исходный runner и прежние208 тестов также доступны через Git history до retirement
(например commit `6ebb59088a1976919dd2df2be717922754e4ed6a`). Для исследования извлекать
архив/clone в отдельный **локальный** каталог, не поверх рабочей копии и не запускать
автономный loop. Не распаковывать private архив в публичный checkout.
`git bundle verify <путь>` проверяет bundle без изменения текущих refs/history.
Секреты/дампы/логи никогда не включать в Git.

## Что перенесено и что удалено

| Прежний компонент | Решение |
|---|---|
| runner.py общие atomic/path/JSON helpers | scripts/quality/common.py |
| verify.py SQL lexer/reviewed ledger checksum и actual reports | scripts/quality/migrations.py, reports.py |
| probe.py реальный HTTP/DB gate | scripts/quality/probe.py, отдельная новая test schema |
| github_sync content/lockfile/PII/Gitleaks/whitespace и Git read checks | scripts/quality/source_policy.py; не имеет commit/push API |
| Pipeline Docker prepare/readiness/bounded network build retries | scripts/dev/services.py и local.py |
| local MinIO pinned source/license/cache/ARM build | infrastructure/local-minio/Dockerfile, без изменения bytes |
| Compose, Gitleaks config | infrastructure/compose.yaml, infrastructure/security/ |
| Skills metadata/reference/instruction-only checks | scripts/quality/skills.py; все8 Skills сохранены |
| task/stage queue, loop/retries model calls, permission preflight, reverify CLI | удалены из активного source tree |
| automatic Git transactions/commit/push и authorship migration CLI | удалены; original attestation/state остались private |
| 208 старых automation tests | исходники сохранены archive/Git; полезные SQL/report/secret/lockfile/whitespace/services/Skills behavioral cases перенесены в scripts/quality/test_*.py |

Queue/CLI/transaction/history-migration тесты относятся к удалённым механизмам и
больше не исполняются как активные tests. Их сохранение в архиве не объявляется
новым PASS208. Новые результаты и число активных checks фиксируются отдельно в
DEVELOPMENT_LOG; app suites не удалены и их assertions не ослаблены.
