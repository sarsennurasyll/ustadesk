# UstaDesk — локализованное отображение и точный ввод KZT

Дата: 2026-10-24. Продолжение AUD-010 и REMEDIATION_05. API/ledger contracts
остаются integer tiyn и ISO timestamps. ADR-041, OpenAPI и техническая память
обновлены. Публичные проекции не получают author identity.

## Причина и исправление

Mobile/portal показывали raw ISO, UUID автора и document enum. Mobile принимал
и показывал целые tiyn. Теперь shared/presentation форматирует даты с явным
Asia/Almaty, ru/kk/en названия документов/языков и точные KZT суммы. UTC daily
chart сохраняет свой календарный день. Неизвестные значения получают безопасные
локализованные fallback, некорректные суммы не округляются.

MoneyInput хранит decimal draft отдельно от integer RHF/domain value: 12.34 и
12,34 преобразуются в 1234 tiyn без float multiplication. Знаки, grouping,
экспонента, больше двух знаков после separator и unsafe integers отклоняются.
Payment retry keys, запрет потери неподтверждённой операции, складские транзакции
и серверные денежные ограничения сохранены. Intake, estimates, inventory и
manual finances используют один адаптер.

Private repair journal, diagnostic history и dashboard добавляют nullable
actorName: один batched tenant-scoped membership/name lookup внутри прежнего
read snapshot. Это текущее display name, не исторический снимок. Email/user
relation не передаются; employee permissions не расширены; public projections
не включают имена или membership IDs.

Реальные runtime tests обнаружили ещё два дефекта первоначальной реализации:
Hermes не поддерживает Intl.NumberFormat.format(BigInt), хотя BigInt arithmetic
работает; Chromium ICU для kk-KZ вернул placeholder M10. Итоговая реализация
группирует точную integer string и использует явные ru/kk/en month names. Intl
применяется только для Gregorian numeric date/time parts и timezone conversion.
Node success до этих двух runtime проверок не считался завершением.

## Проверки

| Проверка | Фактический результат |
|---|---|
| Новый presentation unit suite | 9/9; оба separators, safe boundary, огромные/отрицательные суммы, invalid input, три языка, Gregorian dates, timezone/day boundary, все шесть PDF labels |
| Новый real HTTP/PostgreSQL author suite | 3/3; owner/assigned technician/foreign tenant, private/public projections, no email/member-list privilege, mixed foreign author IDs |
| Весь Vitest suite | **398/398**, 0 failed/pending, exit 0; 109.1 s с работающим emulator |
| Automation suite | **188/188**, exit 0; 171.1 s; recovery/SQL/sandbox/Git commit/push tests используют local mock remotes |
| Real Chromium | **16/16**, exit 0; ru/kk/en × light/dark × 390/1280px, KZT/date/document labels, approval expiry, одно explicit persisted approval/reload |
| Native Android | **19/19**, exit 0; exact KZT input, section draft, real lost-response retry → ровно один DB payment 1234 tiyn, same request key; owner/assigned technician scope |
| Lint, bash -n, Prisma validate/generate | exit 0 |
| Android Hermes export / Vite portal build | exit 0; 35.7 / 1.3 s; outputs только ignored tmp |
| Security / integrity | Publication content policy и Gitleaks сохранены; candidate tree прошёл полное сканирование без findings, финальный tree проверяется повторно перед commit/push. 54 protected tracked files совпадают с исходным audit baseline, 36 Git transaction journals не изменяются. |

Оригинальный portal money unit test сначала воспроизвёл несоответствие presentation
(exit 1); focused suite после исправления 11/11, включая два прежних portal tests.
Первый native attempt прерван системным Digital Wellbeing ANR в одноразовом
emulator. Второй выявил настоящий Hermes render error и не был засчитан.
Browser failed kk month check сохранён как private reproducer. Исправления не
ослабляли assertions или required gates.

Environment: Node24/macOS ARM64, owned read-only Pixel_6 API36/Expo Go55.0.7,
реальный loopback API/PostgreSQL/S3 и отдельный временный Mailpit. Каждому DB
прогону создавалась новая test_run_* schema; схемы, volumes и данные не удалялись.
Browser использовал отдельный synthetic tenant и собственный Chromium profile
с включённым sandbox. Product Vite proxy/config не менялся ради теста.

Private evidence: `.codex-progress/tmp/remediation-06-20261024/` — final-tests.json,
automation-tests.log, build-checks.json, native-core-final.log, payment-oracle.json,
portal-presentation-results.json и publication-checks/. Raw fixtures, capabilities,
request keys, ENV и process logs остаются вне Git. Browser/native setup и команды:
[tests/native/README.md](../../tests/native/README.md).

## Публикация и ограничения

Пользователь отдельно разрешил commit/push после проверенного блока исправлений.
Первая публикация включает накопленные REMEDIATION_01–06 и audit sources/evidence.
Protected PROGRESS.md имеет предшествующие изменения runner и в audit commit не
включается. Исходные task journals, SHA и receipts не переписываются; новые
фиктивные NN-MM transactions не создаются. Только codex/ustadesk-development,
обычный fast-forward push с подтверждением точного remote SHA.

Размещение PNG приведено к существующей assets policy, два audit fixture scripts
используют разрешённые synthetic telephone values. Original audit inventory
сохранён: [PUBLICATION_LAYOUT.md](PUBLICATION_LAYOUT.md). Это не исключение
lockfile/изображений из scanner и не новый allowlist.

iOS, physical devices, standalone release builds/API35 не проверялись. Native
проверка этого блока покрывает payment input/retry; все RHF формы на устройстве
повторно не проходились. Явно подписанные ISO date inputs пока остаются ISO:
этот блок меняет display, date picker требует отдельного UI изменения. Нерешённые
dependency risks и AUD-005/006/capacity findings не объявляются исправленными.
Следующий технический блок — измеренная оптимизация reports/socket polling.

Последняя подготовка publication tree обнаружила только лишнюю пустую строку
в конце новой, ещё не опубликованной audit migration 202610240024. Она удалена
без изменения SQL statements; новый isolated schema migrate deploy и все
10 audit HTTP/DB/concurrency regressions повторно прошли (exit 0). Прежние
committed migrations не менялись. Native/browser screenshots просмотрены: нет
Hermes render crash, KZT/date labels читаются; kk month отображается как «қаз.».

Выбранные synthetic screenshots: [Android payment history](assets/screenshots/remediation06-payment-history.png),
[portal kk](assets/screenshots/remediation06-portal-date-kk.png),
[portal ru](assets/screenshots/remediation06-portal-date-ru.png),
[portal en](assets/screenshots/remediation06-portal-date-en.png).

Own fixture, Metro, read-only emulator и временный Mailpit остановлены после
проверок. Исходные четыре Docker services не останавливались.
