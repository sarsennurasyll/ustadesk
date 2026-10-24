# UstaDesk — mobile navigation / safe area remediation

Дата: 2026-10-24. Продолжение AUD-007/008 из [плана](REMEDIATION_PLAN.md).
Изменения реализованы и проверены локально; это не полное закрытие release/device
gate. Исходный аудит и его скриншоты остаются историческим результатом.

## Что изменилось

- Orders сразу показывает рабочий список; поиск, основное действие «Создать» и
  вход в фильтры закреплены над ним. Статусы/приоритет/просрочка/мастер — в sheet
  с закрытием и сбросом. Backend filters, debounce, tenant keys и RBAC сохранены.
- Карточка начинает с обзора. Меню открывает статус/согласование, диагностику,
  сметы, платежи, запчасти, фото и журнал; finance доступен только admin ролям.
  Посещённые формы остаются смонтированными и скрываются от accessibility tree.
  Переключение не выбрасывает draft или исходный idempotency key.
- «Назад»/Android back при неподтверждённом платеже/складском запросе возвращает
  к нужному разделу и объясняет повтор. HTTP/Decimal/transaction semantics не
  менялись. Это сохранение в живом экране, не durable recovery после process death.
- «Ещё» разделяет аккаунт/доступ, уведомления, сканер и настройки. Camera preview
  закрывается при tab blur, unmount при выходе из scanner; запоздалое разрешение
  не открывает камеру вне focused screen. Для камеры retained-panel исключение.
- Auth/bootstrap используют реальные safe-area insets уже установленного Router
  provider. Root задаёт StatusBar по теме; auth поддерживает keyboard avoidance,
  прокрутку и возврат к началу при смене формы. Нет фиксированного status-bar padding.

Owning files: `apps/mobile/src/ui/{kit,sections}.jsx`, `repairs/{screen,workplace,
payments,parts,document-scanner}.jsx`, root/auth/protected layouts, More и ru/kk/en
словари. Новые локальные native tests: `tests/native/{mobile-fixture.js,
mobile-layout.py,README.md}`. ADR-039 и navigation/module/context/stage docs обновлены.
Новых зависимостей, REST contracts или миграций в этом блоке нет.

Выбор insets/keyboard API сверялся с установленными Expo 55/RN 0.83.10 и
[Expo safe areas](https://docs.expo.dev/develop/user-interface/safe-areas/),
[KeyboardAvoidingView](https://reactnative.dev/docs/keyboardavoidingview),
[ScrollView](https://reactnative.dev/docs/scrollview#keyboardshouldpersisttaps).

## Реальное Android evidence

Отдельный read-only Pixel_6/API36 ARM64, Expo Go 55.0.7, loopback Metro/Express,
реальные PostgreSQL/private S3. Fixture создаёт новую изолированную test_run schema
и синтетические записи. HTTP/WebSocket proxy не подменяет API: для одного платежа
он уничтожает реальный успешный ответ **после DB commit**. Никакого внешнего SMTP,
Expo push, загрузки проекта или production данных.

До исправления (предыдущий UI в clean copy блока 03) четыре корректно выполненные
native проверки воспроизводят четыре finding: title y=52 при status inset 128 px,
список/создание после фильтров и отсутствие прямых Settings. После исправления
title y=180, status inset 128; эффективный tall-cutout inset 126 px подтверждён
Android `dumpsys window`, а не только выбранной настройкой overlay.

| Проверка | Фактический результат |
|---|---|
| Native core | **19/19**, exit 0: auth/list/create/settings, ru/kk/en, theme, back, sections/draft, lost-response retry, filters, technician scope. |
| Native layouts | **12/12**, exit 0: 360dp/font 1.3 и ~411dp/font 2.0, login/register/recovery, keyboard и реальные ошибки формы. |
| Compact navigation/camera/dark auth | 9 последовательных UX assertions passed: 360dp список/create/diagnostics/settings, camera open/blur/menu, dark auth ru/kk/en. Первоначальный последующий cutout probe остановился на неверном parser формата Android Rect; см. ниже. |
| Targeted cutout rerun | **2/2**, exit 0 после исправления parser теста: реальный положительный cutout inset и header за пределами максимального системного inset. |
| Независимый camera oracle | После tab blur и после More menu — **0 active camera clients**, два CONNECT и два DISCONNECT в Android Camera Service. |
| Payment oracle | Два настоящих POST/201 с одним ключом; **одна** Payment/amountMinor=1234 в PostgreSQL. До подтверждения сумма/ключ сохранены и back защищён, после подтверждения draft пуст. |

Мастер вошёл своим пользователем, сменил организацию на workshop fixture и увидел
только назначенный заказ, без intake и finance menu. Это native UI coverage;
server isolation/ledger/concurrency отрицательные проверки выполняет Node suite.

Исправлены ошибки самого native harness: Expo Go onboarding, координаты input
после предыдущей клавиатуры, возврат к началу auth и Android `Rect(0, 126 - 0, 0)`
вместо предполагавшегося comma-only формата. Failed attempts сохранены. Ожидание,
что клавиатура останется открытой после drag, заменено отдельными проверками
открытия IME и доступности submit после editing/scroll: Screen явно использует
`keyboardDismissMode="on-drag"`. Неверные harness attempts не считаются дефектами
продукта или успешными полными suites. Targeted cutout rerun не повторяет остальные
девять уже прошедших compact UX assertions.

Выбранные скриншоты (только synthetic data; Tools bubble принадлежит Expo Go):

- [Auth до](assets/screenshots/remediation04-auth-before.png) / [после](assets/screenshots/remediation04-auth-after.png).
- [Orders 360dp](assets/screenshots/remediation04-orders-360dp.png), [More](assets/screenshots/remediation04-more.png).
- [Dark Settings](assets/screenshots/remediation04-settings-dark.png), [dark auth kk](assets/screenshots/remediation04-auth-dark-kk.png).
- [Effective cutout](assets/screenshots/remediation04-auth-cutout.png), [keyboard/font 2.0](assets/screenshots/remediation04-keyboard-font2.png).

## Cumulative checks

Node 24/macOS ARM64. `npm test -- --maxWorkers=2`: **378/378 passed**, 0 failed,
0 pending, exit 0 (115.6 s). Все прежние task/stage и audit regressions включены;
UI проверяется отдельно на Android, Node suite не является render-тестом JSX.
SMTP использовал отдельный настоящий Mailpit v1.24.2/default flags, loopback;
исходный Mailpit и его данные не перезапускались. Прежний intermittent SMTP
GREETING_TIMEOUT остаётся отдельным вопросом среды, не объявляется исправленным.

`python3 -B -m unittest discover -s scripts/automation -p 'test_*.py'`:
**188/188 passed**, exit 0 (98.8 s), включая mock Git recovery/push. Настоящего push
не было. `bash -n auto-codex.sh`, `git diff --check`, final ESLint/max-warnings=0 —
exit 0. Android Hermes export после camera follow-up — exit 0 (8.3 s), Vite portal
build — exit 0 (1.0 s). Builds сохранены только в ignored workspace tmp.
Gitleaks с прежней конфигурацией и без inline bypass: **434 файла, 0 findings**,
exit 0. Проверены текущие tracked/untracked неигнорируемые исходники и документы,
включая новые screenshots. Все **54 protected tracked files** совпадают с audit
baseline, HEAD не менялся; исходное изменение PROGRESS сохранено без правок.

Приватное evidence: `.codex-progress/tmp/remediation-04-20261024/` —
baseline-controlled.log/baseline-native-results.json, after-native-extended.log,
after-native-results.json, after-layouts-fixed.log/after-layouts-results.json,
after-compact-fixed2.log/after-compact-results.json, after-cutout-fixed.log,
after-cutout-results.json, camera-oracle.json, payment-oracle.json, full-tests.json,
automation-tests.log и build-checks/final-build-checks.json. Credentials, raw logs,
request keys и runtime ENV не предназначены для Git. Native run instructions:
[tests/native/README.md](../../tests/native/README.md).

## Ограничения / продолжение

- API35, iOS, физический бюджетный Android, standalone/release build, полный
  usability/pilot и accessibility screen-reader не проверены этим блоком.
  AUD-007/008 реализованы в пределах описанного API36 coverage; их полный release
  gate остаётся открытым. Camera permission race закрыт guard/code review;
  отдельный стресс-тест запоздалого native permission callback не выполнен.
- После process death несохранённые drafts/preferences не гарантируются.
  Следующий блок — AUD-009/010: validated locale/theme persistence, локализованное
  представление дат/документов и точное KZT↔tiyn без floating-point ошибок.
- Dependency findings из REMEDIATION_03 и остальные пункты исходного аудита этим
  UI блоком не закрываются. Повторного заявления об отсутствии уязвимостей нет.
- Только собственные fixture/Metro/read-only AVD/временный Mailpit остановлены;
  существующие Docker services, volumes, данные и миграции сохранены. Runner не
  запускался; Git commit/push, journals/state и success receipts не создавались.
