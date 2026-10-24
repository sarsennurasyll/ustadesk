# UstaDesk — частичное устранение dependency vulnerabilities

Дата проверки: 24.10.2026. AUD-011 исправлен **частично**: один первичный finding
устранён, три остаются открытыми. Основание — audit commit
`227f16ade84cdce891e1d779a9868d8ffeb6f1f7` и локальные исправления двух предыдущих
блоков. Исторические отчёты не переписаны; commit/push/runner run не выполнялись.

## Исправление Prisma config merge

@prisma/config 6.19.3 использует deepmerge-ts 7.1.5. Циклические graphs вызывают
RangeError/переполнение стека: [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx).
Поведение воспроизведено на retained baseline в отдельном Node child: 64 MiB heap,
256 KiB stack, ограниченное время, без доступа к клиентским данным.

Root package.json задаёт override **только**
`@prisma/config@6.19.3 → deepmerge-ts 8.0.2`. В lockfile относительно начала этого
блока изменён один package entry. Prisma CLI/client остаются 6.19.3, Expo/Router
остаются на SDK 55. Изменения application source, схем/миграций и HTTP contracts
для этого исправления не требуются. ADR-038 фиксирует границу решения.

Это переход вне range, заявленного родителем, поэтому проверен реальный consumer:
config package динамически импортирует safe deepmerge как c12 merger. Его
проектные config shapes — records/paths, без Map. [Breaking changes v8](https://github.com/RebeccaStevens/deepmerge-ts/releases/tag/v8.0.0)
включают deep Map merge и mutation/type API; эти API/формы consumer не использует.
FastUnsafe variants не применяются. При смене версии Prisma/формы config этот
точечный override нужно пересмотреть; глобального override на все consumers нет.

Пять новых tests/unit/dependency-security.test.js проверяют:

1. Recursive graph merge в bounded child: сохранены оба значения и cycle,
   нет RangeError, исходный объект не мутирован.
2. Merge records/arrays сохраняет ожидаемый результат и исходные containers.
3. Реальный loadConfigFromFile/c12 разрешает schema/migrations paths.
4. Invalid config отвергается без частично принятого config.
5. Реальный Prisma CLI validate работает с explicit config, без DB connection.

До исправления: 4 passed / 1 failed, exit 1. После: 5/5, exit 0.
Отдельный baseline probe сохранил `{error: RangeError}`. Первый npm install с
новым override оставил старый locked package; это выявили failed regression и
npm ls. Затем адресный npm update deepmerge-ts обновил единственную lock entry.
Ошибка не скрывалась, диагностические журналы сохранены. Чистый npm ci уже
правильно устанавливает исправленную версию без дополнительного update.

## Остаток — не считать устранённым

Полный npm audit: **11 → 8 записей**, **5 high, 3 moderate, 0 critical**, exit **1**.
Ушли deepmerge-ts и две родительские записи @prisma/config/prisma: это одна
первичная vulnerability и её цепочка, не три отдельных подтверждённых exploits.

| Первичный finding | Проверенная причина, почему остаётся | Дальнейшее действие |
|---|---|---|
| node-forge / RSA verification, high | [Advisory](https://github.com/advisories/GHSA-86w9-cpqp-85rv) не указывает patched release; npm latest 1.4.0 affected. | Проверить upstream fix перед включением signing/OTA. Здесь signing/upload не выполняется, риск не принят. |
| Expo CLI → Zod 3, high | [Patch](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) начинается с 4.6.6; CLI 55.0.37 требует ^3.25.76. App/shared Zod уже 4.6.7. | Согласованный CLI/SDK upgrade и проверка DevTools/MCP schema consumers. Непроверенный override major не применён. |
| Router → query-string → decoder, moderate | [Patch](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr) начинается с decoder 0.5.0 (ESM); текущий query-string 7.1.3 — CJS. Реальная изолированная установка с decoder 0.5.1 падает на обычном parse с TypeError/decodeComponent is not a function. | Совместимый Router/SDK upgrade, native deep-link regressions. Не применять decoder override напрямую. |

Registry metadata подтверждает latest совместимых веток: Expo 55.0.32,
CLI 55.0.37, Router 55.0.18 и Prisma 6.19.3. Query-string 7 latest — 7.1.3.
SDK downgrade/Prisma major migration, vendor fork и audit allowlist не применены.
Наличие неполностью устранённых high findings не объявляется допустимым только
потому, что они относятся к инструментам. Не доказан remote exploit через
UstaDesk REST; это также не доказательство отсутствия всех путей эксплуатации.
Дальнейшую отладку Expo следует ограничивать localhost; публичный Expo server,
недоверенные signing certificates и внешняя доставка в этом блоке не использовались.

## Фактические проверки

Node 24/macOS ARM64; реальные локальные PostgreSQL 17/private S3. Только новые
test_run schemas и синтетические fixtures, без reset/удаления прежних данных.

| Проверка | Результат |
|---|---|
| Новый focused suite | 5/5 passed после fix, 0 pending, exit 0; исходный recursive case падает на baseline. |
| Полный проект | **378/378 passed, 0 failed, 0 pending**, exit 0, 63.0 s. Включает прежние task/stage suites, HTTP/DB/concurrency/restore и оба предыдущих блока. |
| Чистый npm ci | exit 0, 20.2 s; новый workspace/node_modules, lifecycle scripts включены. Prisma postinstall generation отложена и отдельно успешно выполнена. |
| Чистое дерево | npm ls, Prisma generate/validate, lint — exit 0; 10 focused dependency/form tests passed, 0 pending. |
| Android Hermes export / portal build из чистой установки | exit 0, 16.0 / 1.4 s. Это builds, не device/UI/standalone audit. |
| Lint рабочего дерева | exit 0, max-warnings=0. |
| Secrets / syntax / diff | Gitleaks: 421 source/audit files, 0 findings, exit 0 с прежней конфигурацией; bash -n и git diff --check — exit 0. |
| Полный npm audit | exit 1, 8 записей (5 high, 3 moderate), 0 critical. Scanners не ослаблены. |
| Integrity | 228 source/config/lock/OpenAPI files совпадают с clean copy; 54 protected tracked files совпадают с baseline, HEAD прежний. |

Команды: `npm update deepmerge-ts --ignore-scripts --no-audit --no-fund` после
добавления точечного override; `npm ls --all --json`; `npm audit --json`;
`npm test -- tests/unit/dependency-security.test.js`; `npm test -- --maxWorkers=2`;
чистый `npm ci`, Prisma generate/validate, `npm run lint`, Android export и portal build.
Все cache/build/log outputs — только в workspace tmp/cache.

Приватные журналы: `.codex-progress/tmp/remediation-03-20261024/`:
regression-before/fixed.json, cycle-baseline.json, dependency-checks.json,
audit-fixed.json, full-tests.json, clean-checks.json, clean-regressions.json,
build-checks.json, uri-compatibility-result.json, integrity.json.
Прежние install-only failed checks сохранены отдельно от fixed checks.
Журналы/ENV/tokens/локальные БД не предназначены для Git; этот отчёт не является
runner success receipt и не меняет Git transaction evidence.

## Ограничения и продолжение

- SMTP проверен с отдельным настоящим Mailpit v1.24.2/default flags, только loopback.
  Исходный Mailpit и его данные не перезапускались; прежний GREETING_TIMEOUT
  остаётся отдельной проблемой среды (REMEDIATION_01).
- Прежние миграции, volumes, 36 задач, Skills, runner, journals и PROGRESS не
  редактировались. Постоянная development DB не мигрировалась. AttachmentDeletion
  migration из первого блока всё ещё нужна до обновления основной API.
- 188 automation tests уже прошли в первом блоке; код автоматизации с тех пор не
  менялся. Повторная независимая проверка всего продукта/native/production и
  формальное закрытие findings новым reviewed commit SHA ещё не выполнены.
- AUD-011 остаётся открытым частично; три остаточные цепочки требуют upstream fix
  либо отдельной совместимой миграции SDK. Следующий небольшой независимый блок
  плана — mobile navigation/safe area (AUD-007/008); он не закрывает эти риски.
