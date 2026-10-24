# UstaDesk — UI/UX Audit

Commit `227f16ade84cdce891e1d779a9868d8ffeb6f1f7`. Оценка основана на реальных PNG, UIAutomator, Chromium и коде. Скриншоты не рисовались и не заменялись макетами. PDF contact sheet — уменьшенные реальные rasterized pages, не образец предполагаемого дизайна.

## Среда и границы

Android: собственный read-only Pixel_6 AVD, API36 ARM64, host Metal GPU, Expo Go55.0.7, Metro localhost. APK магазина/standalone release не собирался. Первый запуск с software GPU вызвал системные ANR Android/SystemUI; после закрытия только собственного emulator и запуска host GPU удалось пройти сценарии. Этот ANR не считается crash UstaDesk. Круглая Tools/шестерёнка на screenshots принадлежит Expo Go.

Browser: настоящий Chrome через Playwright, 390×844 и1280×900, light/dark, ru/kk/en. 23 behavioral checks; дополнительно axe-core на6 mobile-size комбинациях theme/locale:0 автоматических WCAG2A/AA/21AA/22AA violations, по24 passed checks, incomplete0. Это не сертификат доступности и не тест TalkBack/VoiceOver. Selected screenshots открыты и просмотрены; все18 PDF отрендерены, contact sheet просмотрен, DELIVERY-kk проверен крупно.

## Нативные сценарии

| Сценарий | Что реально исполнялось | Итог/остаток |
|---|---|---|
| Login | Ввод синтетических Owner, Technician, Administrator credentials, настоящий API login | Успешно, защищённые Tabs открываются |
| Register | Реальная форма, пустой Submit, inline errors | Валидация работает; successful register отдельно подтверждён HTTP E2E, не всей native формой |
| Recovery/reset/invitation | Переключены и отрисованы все три формы | Layout/labels осмотрены; их complete success flow подтверждён API suites, не целиком native |
| Dashboard/reports | Реальные persisted counts, financial totals, reconciliation | Доступны администратору; финансовая модель/tiyn явно подписаны |
| Customers/devices | Customer list, device view, history, create editor | Данные отображаются; отдельные CRUD positive flows — real API suites |
| Orders | Filters/list/detail/transition choices/journal | Работает, но filters отодвигают список (AUD-007) |
| Diagnostics/estimates | История/estimate/version/approval/workflow в карточке | Persisted estimate и решение отображаются; создание подтверждено HTTP E2E |
| Inventory | Real stock item, zero/low stock, пагинация | Отображается; reserve/consume/race прошли HTTP+DB |
| Payments | Finance summary/methods/history в repair detail | Backend payment/refund/idempotency проверены; весь платёжный ввод на native не завершался |
| Notifications/settings | Inbox, disabled/unconfigured channels, сотрудники/сессии, locale/theme | Не выдаёт unconfigured delivery за успех; navigation перегружена |
| Role restrictions | Technician → Customers, More; administrator reports | CRM forbidden отображается без данных; privileged controls скрыты внутри панели, но недоступная CRM tab остаётся видимой |
| Cold restart | Force-stop собственного Expo Go, повторный launch, identity техника проверена по More | SecureStore session восстановлена; ru/system вместо English/Dark — AUD-009 |
| Network interruption | Удалён только port3000 reverse собственного emulator, refresh; mapping восстановлен, retry | Ошибка обновления показана, затем persisted counts вернулись; пользовательская Mac сеть не отключалась |

Для всех форм не утверждается полный native end-to-end успех. Ни scan реальной камеры, ни выбор реального пользовательского изображения, ни push permission/device delivery не проверялись.

## Визуальный вердикт

Интерфейс функционален как инженерный MVP, но пока не соответствует заявленному premium B2B уровню. Палитра, читаемый базовый размер, иконки Tabs и сохранение серверных ограничений уже есть. Большинство действий выглядят одинаково: full-width outlined buttons и обычные labels, без достаточного отделения primary actions, summaries и secondary controls.

Подтверждённые проблемы:

1. **AUD-007 / Medium:** filters занимают несколько экранных областей перед заказами; длинная карточка объединяет все формы/истории. More соединяет account/employees/inbox/scanner/preferences в один поток. Нужны compact filters, ясная секционная навигация и отдельные Settings.
2. **AUD-008 / Medium:** auth header пересекается со status bar. Safe area нужна на login/register/recovery, а не только внутри Tabs header.
3. **AUD-009 / Low:** preference store только in-memory, cold restart сбрасывает язык/тему.
4. **AUD-010 / Low:** raw ISO date и UUID актёра, документ `DELIVERY (ru)` в любом языке. Mobile суммы в tiyn подписаны честно, но для оператора удобнее ввод/display в KZT с точным преобразованием в integer minor units.

Дополнительные рекомендации, не представленные как отдельные доказанные crashes: field-specific ошибки вместо общего «проверьте поле», более явные amount/reason labels в payment form, подтверждение важных destructive/business действий, отдельные loading skeletons и pull-to-refresh вместо доминирующего Retry. JSX `Screen` принимает refreshControl, но это само по себе не доказывает наличие pull-to-refresh на каждом экране. Нельзя считать эти требования закрытыми по одному UI Kit.

## Темы, локали, адаптивность, доступность

- Native ru/light, kk/dark и en/dark реально отображались; корректные қазақ әріптері видны на screenshots. Выбранная тема меняет content/header/tabs, protected status bar подстраивается.
- Portal все12 комбинаций viewport/theme/locale: horizontal overflow отсутствует; длинная строка с literal HTML безопасно переносится. Layout остаётся читаемым на390px. Raw timestamps и enum остаются проблемой presentation.
- Portal body16px/h1 32px; real control heights около40–42px. Это ниже комфортной цели44–48px, но само по себе не доказывает нарушение WCAG2.2 AA minimum target24px.
- Native buttons minHeight48dp, accessibilityRole/state; loading labels/live regions есть. Inputs имеют accessibility labels. Полный screen-reader focus order, contrast всех dynamic states, 200% font scale и one-handed usability не сертифицированы.
- Browser explicit focus outlines, labels, language attribute и aria-live присутствуют; axe6views дал0 violations. Approval input/keyboard и decided state также осмотрены браузерным сценарием; axe coverage здесь относится к tracking views.

## Portal и PDF

Tracking не показывает private customer notes, GET approval не принимает решение. Checkbox и disabled submit ясно объясняют согласие; один явный POST, reload без повторной записи. Offline refresh скрывает старую capability projection, затем Retry восстанавливает её. Для invalid token отображается unavailable.

18 настоящих PDF:6 типов ×3 языка, реальные S3 bytes, PDF headers/hash, Poppler render. В просмотренном DELIVERY-kk читаемы казахский шрифт, длинная model string, суммы и signature fields; clipping не обнаружен. Contact sheet всех18 не показал пропавших блоков. PDF не tagged, accessibility/юридическая пригодность/печатный workflow отдельно не подтверждены. QR документа — внутренний идентификатор с auth, а не разрешение на анонимное скачивание.

## Ключевые доказательства

- [Login: safe-area defect](assets/screenshots/android-login.png)
- [Пустая registration validation](assets/screenshots/android-register-validation.png)
- [Orders: первый экран filters](assets/screenshots/android-orders-filters.png), [список ниже](assets/screenshots/android-orders-list.png)
- [Repair workflow и money](assets/screenshots/android-order-reverse-3.png)
- [Technician CRM denial](assets/screenshots/android-technician-crm-forbidden.png)
- [kk/dark preferences](assets/screenshots/android-settings-kk-dark.png), [native devices en/dark](assets/screenshots/android-devices-en-dark.png)
- [Cold restart с identity](assets/screenshots/android-cold-restart.png)
- [API unavailable](assets/screenshots/android-api-unreachable.png), [recovered](assets/screenshots/android-api-recovered.png)
- [Financial report](assets/screenshots/android-admin-financial-report.png)
- [Portal mobile ru/light](assets/screenshots/portal-mobile-light-ru.png), [desktop kk/dark](assets/screenshots/portal-desktop-dark-kk.png)
- [Approval до решения](assets/screenshots/approval-before.png), [после](assets/screenshots/approval-after.png)
- [18 PDF contact sheet](assets/screenshots/pdf-contact-sheet.png), [DELIVERY-kk крупно](assets/screenshots/pdf-delivery-kk.png)

Все контакты на изображениях — синтетические audit-fixtures. QR tracking содержит тестовую capability, которая отозвана при завершении аудита. Не использовать screenshots как источник действующих ссылок.
