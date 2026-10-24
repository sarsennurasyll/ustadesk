# UstaDesk — persisted mobile preferences

Дата: 2026-10-24. AUD-009 исправлен в рабочем дереве; это продолжение
[REMEDIATION_04.md](REMEDIATION_04.md). Исходные audit findings и Git state
не переписываются. AUD-010/presentation остаётся следующим отдельным блоком.

## Причина / изменение

`preferences.js` создавал только in-memory Zustand store: native process death
восстанавливал SecureStore session, но возвращал locale/theme к ru/system.
Теперь отдельная запись `ustadesk.preferences.v1` содержит строго
`{version: 1, locale, theme}`. Использован уже установленный Expo SecureStore,
без новой storage dependency. Session key, identity, tokens и tenant cache в эту
запись не попадают. UI preferences сохраняются независимо от logout/tenant switch.

Portable controller в `apps/mobile/src/preferences.js` сохраняет API прежнего
bound hook. `preferences-native.js` владеет native storage adapter. Root ждёт
hydration до монтирования auth/session UI. Valid locales — ru/kk/en, themes —
system/light/dark; остальные поля не загружаются в store. Некорректные JSON/fields
и неизвестные версии получают безопасные defaults без немедленной перезаписи
исходного record. Проверка setters также запрещает inherited names вроде constructor.

Reads single-flight; поздний read не отменяет ранний выбор пользователя. Writes
сериализованы, статус старой записи не отменяет результат новой. При read failure
приложение работает с текущими/default values и не перезаписывает непрочитанный
record: retry сначала повторяет read/merge. Write failure сохраняет выбор в UI
и предлагает явный retry. Сообщения Auth/Settings переведены на ru/kk/en.
ADR-040; navigation/architecture/module/context/stage docs обновлены.

## Фактические проверки

Node 24, macOS ARM64; новые additive filesystem/test_run fixtures, реальные
локальные PostgreSQL/S3/Mailpit. Данные прежних schemas/volumes не очищались.

| Проверка | Результат |
|---|---|
| Новый `tests/unit/mobile-preferences.test.js` | **8/8**, exit 0. Настоящие files: новый controller/cold restore, все 9 locale/theme пар, malformed/future data, field allowlist, hydration race/single-flight, write ordering, реальные EISDIR read/write errors и retry. Нет mocks Zustand/native modules. |
| Полный Node suite | **386/386 passed**, 82 files, 0 failed/pending, exit 0 (60.7 s, финальный повтор). Все прежние task/stage/HTTP/DB/concurrency/audit suites включены. |
| Реальный Android preferences suite | **9/9**, exit 0: fresh ru/system, authenticated cold restore, en/dark, kk/system, OS theme change, ru/light, logout и anonymous cold restore. |
| Visual check | Просмотрены настоящие screenshots en/dark и kk/system dark→light: palette/StatusBar меняются вслед за системной темой, System остаётся выбранной. |
| Lint / syntax / diff | ESLint/max-warnings=0, bash -n auto-codex.sh, git diff --check — exit 0; Python native harness AST parse — passed. |
| Android Hermes export / Vite portal build | exit 0, 9.2 / 1.0 s; outputs только в ignored workspace tmp. |
| Secrets / integrity | Gitleaks с прежними правилами, без inline bypass: **441 файл, 0 findings**, exit 0. Все **54 protected tracked files** совпадают с audit baseline; Git HEAD прежний. |

Native environment: отдельный read-only Pixel_6/API36 ARM64 и Expo Go 55.0.7,
localhost Metro/настоящий API с новой test schema. Между проверками выполнялся
force-stop **только Expo Go в этом owned emulator**, затем повторный launch с
сохранением vault. Чтение preferences не уничтожает session; выход из session
не уничтожает preferences. Никаких test-only bridges, подменённого SecureStore
или ручной записи фиктивного native результата.

Node cumulative suite использовал отдельный настоящий loopback Mailpit
v1.24.2/default flags. Старый Mailpit не перезапускался; исходный intermittent
GREETING_TIMEOUT не объявляется исправленным. 188 automation tests ранее в этом
же блоке работ прошли в REMEDIATION_04; automation source/config с тех пор не
менялись. Они не считаются новой проверкой native persistence.

Финальный просмотр добавил проверку ожидания отложенного retry-read: новый
assertion воспроизвёл ранний выход `whenIdle` (7/8), затем ожидание активного read
исправлено. Focused suite повторно 8/8, весь финальный suite 386/386. Native
application bootstrap вызывает hydrate; этот тестовый drain не меняет его путь.
Предыдущий полный run 86.6 s сохранён как initial-full-tests*, failed/fixed
reproducer — retry-drain-before/fixed.{log,json}.

Evidence (private/ignored): `.codex-progress/tmp/remediation-05-20261024/` —
preferences-tests.json, full-tests.json/full-tests-result.json,
native-preferences.log/after-preferences-results.json, build-checks.json,
final-build-checks.json, final-gitleaks-result.json, integrity.json и screenshots.
Native command: `python3 -B tests/native/mobile-layout.py --suite preferences
--evidence .codex-progress/tmp/remediation-05-20261024`; setup/preconditions:
[tests/native/README.md](../../tests/native/README.md).

Выбранные безопасные screenshots:

- [English/Dark после cold start](assets/screenshots/remediation05-preferences-cold-en-dark.png).
- [Қазақша/System dark после cold start](assets/screenshots/remediation05-preferences-cold-kk-system-dark.png).
- [Та же System preference после смены OS на light](assets/screenshots/remediation05-preferences-kk-system-light.png).
- [Русский/Светлая после cold start](assets/screenshots/remediation05-preferences-cold-ru-light.png).

## Границы

Проверен Android API36/Expo Go. iOS, API35, standalone/release build и ошибки
настоящего platform keychain отдельно не инъецировались; controller corruption/
failure paths проверены реальными filesystem errors. Native persistence не
считается persistence денежных/складских draft/idempotency keys после crash.
AUD-010 (dates/document labels/точное KZT presentation) этим блоком не менялся.
Остальные dependency/capacity/release findings исходного аудита остаются открыты.

Собственные fixture/Metro/read-only AVD/временный Mailpit остановлены. Четыре
исходных Docker services остались healthy. Runner/development tasks не запускались,
Git commit/push и новые journals/receipts не создавались. State/skills/планы/runner
остаются под прежними независимыми gates.
