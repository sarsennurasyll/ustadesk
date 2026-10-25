# UstaDesk — Router URI security и согласованная SDK matrix

Дата: 25.10.2026, baseline6379693. Продолжение AUD-011; это частичное исправление
dependency findings, а не объявление всех ошибок или vendor High закрытыми.

## Причина и выбранное исправление

Установленный Router55 зависел от query-string7.1.3 и decoder0.2.2. В отдельном
локальном fixture с теми же реальными npm версиями parse query6146 ASCII bytes
(`q=` и2048 invalid UTF-8 percent octets) не завершился за2s. Child process имел
heap limit64MiB и был остановлен по timeout. Это availability reproducer, не
проверка наличия строки vulnerable version. [Advisory](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr).

Прямой decoder0.5 ESM override несовместим с CJS consumer; прежнее доказательство
TypeError остаётся в REMEDIATION_03. Новые SDK56/57 тоже используют query-string7.
Опубликованный Router58 удалил эту цепочку. Использован upstream fix с переходом
55→56→57→58: каждый шаг прошёл Expo version check и настоящий Android export.
Ни decoder shim, ни scanner exception/allowlist, ни локальная копия с выдуманным
patched version в проект не добавлены. Бизнес-модули/API/миграции не переписаны.

| Компонент | До | После |
|---|---|---|
| Expo | 55.0.32 | 58.0.19 |
| Router | 55.0.18 | 58.0.26 |
| React Native | 0.83.10 | 0.88.0 |
| React / React DOM | 19.2.0 | 19.3.0 |
| Полный audit | 5 High /3 Moderate /0 Critical | 5 High /0 Moderate /0 Critical |

Версии native modules взяты из bundledNativeModules соответствующих Expo npm
packages. Это [рекомендуемая последовательная процедура](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/),
не автоматический audit force-fix. [SDK58 matrix](https://docs.expo.dev/versions/v58.0.0/)
задаёт Android7+, compile SDK37/target36 и iOS16.4+/Xcode26.4+. Старый Expo Go55
не подходит; для проверки взят официальный stable Go58.0.5 в owned read-only AVD.
Standalone Android/iOS и физические устройства не сертифицированы этим блоком.

## React peer graph и воспроизводимость

Первый Doctor дал19/20: mobile19.3.0 и hoisted root19.3.1. В portal сохранена
точная19.3.0 matrix, а root tests теперь явно объявляют реально используемые
React/DOM19.3.0 dev dependencies. Нет глобального React override. После alignment
Doctor20/20, npm ls --all exit0. Новый SSR regression действительно монтирует
mobile useState/RHF hooks через root React DOM renderer и проверяет результат.

Чистый npm ci --ignore-scripts выполнен отдельно внутри workspace tmp по копиям
актуальных manifests/lockfile. npm ls --all и bounded runtime mount/Router decode
в этом fixture: exit0, один React19.3.0, DOM19.3.0, Router58.0.26. Это проверка
чистой установки/резолюции, не отдельный full-app build из manifest-only fixture.
Основные463 tests и builds выполнялись на полном коде текущего проекта.

## Проверки Router и native workflow

Четыре новых host cases вызывают реальные installed Router URL/codecs: Unicode,
повторяющиеся параметры/plus/hash, arrays/null/undefined, external/internal URL и
malformed percent sequences2048/8192/32768 octets. Последний case работает в
bounded child с64MiB/2s, без mock parser. Вместе с renderer regression добавлено
пять tests; прежние suites/assertions не удалены.

Native links case запускает `/login` с Unicode и6144 malformed percent bytes,
проверяет anonymous UI, English/Russian переключение и отзывчивость. Он использует
прежний cold_restart readiness helper, расширенный аргументом URI: его исходные
ожидания/проверки preferences сохранены. GUI bootstrap budget60s отличается от
2s bound на сам parser; это не SLA холодного development build.

Обнаружен локальный transport issue: Node24/Metro --localhost слушал только::1;
direct127.0.0.1 connection отказано, IPv6 manifest200. Временный IPv4 proxy дал
свежий bundle200 и работающий login для той же ссылки. Scoped
NODE_OPTIONS=--dns-result-order=ipv4first изменил listener на127.0.0.1; `/status`
успешен, proxy остановлен/ADB mapping удалён до verified runs. Нет LAN listener,
изменения global Node settings или подмены app/API. Команда — tests/native/README.md.

Первый cold AVD attempt был failed из-за System UI ANR overlay. Events показали
com.android.systemui, Google geotimezone и messaging, не Expo Go app crash.
Диалог Wait выбран только в owned emulator; приложение/данные не очищались.
Failed reports/screenshots сохранены. Кандидат links использовал упрощённый launch
вместо существующего cold_restart; исправлены readiness sequencing и неверный
русский selector. Эти failed attempts не считаются passing tests.

## Фактические gates

- Финальная matrix: **463/463 Vitest tests pass**,0 failed/pending, exit0.
  Предыдущий candidate462 pass также сохранён; новый renderer test добавлен после
  выявления duplicate React. Focused Router/form/Prisma-config checks14/14 pass.
- ESLint, Prisma validate/generate и реальные migrate deploy новых private test
  schemas: exit0. Android export и Vite portal build на финальной matrix: exit0.
- Doctor20/20, npm ls --all и clean install/runtime проверки: exit0.
- **208/208 automation tests pass**, включая mock Git commit/push и recovery;
  настоящий GitHub тестами не изменялся. Синтаксис runner и whitespace проверяются
  перед trusted publication; Gitleaks/history/content gates не менялись.
- Native **57/57 checks pass**: preferences9, links6, core19, layouts12, compact11.
  Public summary: evidence/mobile-sdk-security.json. Прежние owner/technician,
  payment lost-response/idempotency, locale/theme/cold restart/layout cases сохранены.

Raw evidence: `.codex-progress/tmp/dependency-upgrade-20261025-zxuq3kir/`.
Credentials, APK, logs, UI dumps, screenshots и synthetic DB identifiers остаются
ignored. Backend fixture — реальный Express/PostgreSQL/S3, только loopback;
host mail tests — отдельный owned Mailpit. Внешних отправок/production/EAS нет.
Trusted publisher включает только whitelist source/test/docs и подтверждает SHA
remote; PROGRESS diff и исходные2034 runner state/evidence records сохраняются.

## PostgreSQL diagnosis и оставшиеся ограничения

Предыдущий SIGSEGV17.11/arm64 не объявлен исправленным. Core limit0 не оставил
исторического stack trace. На том же dedicated test DB выполнены два batch по4
independent Node migration processes,8 новых additive schemas; стандартные Prisma
locks не отключались. Все8 прошли, server log за интервал не имеет новых failure/
recovery events. Это не тот же mixed full-suite workload и не доказательство
отсутствия ошибки. Docker image/config/volumes/пользовательские данные не менялись.
Raw diagnosis: `.codex-progress/tmp/postgres-diagnosis-20261025-g6a7y6hh/`.

Полный npm audit по-прежнему exit1:5 High records, две первичные проблемы forge/
Zod3 и их CLI родители. У [node-forge1.4.0](https://github.com/advisories/GHSA-86w9-cpqp-85rv)
нет объявленного patched release; CLI58.1.15 всё ещё требует
[Zod3](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), тогда как fix находится
в4.6.6+. App/API Zod4.6.7 сохранён. Не применялись global major override, audit
exclusion или signing/upload. AUD-011 остаётся частично открытым; риски не приняты.
