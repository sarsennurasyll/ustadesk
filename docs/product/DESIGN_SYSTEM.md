# UstaDesk Design System

Статус: **проект спецификации**, CX-20/CX-21 PENDING. Источник —
[Master Report §15](UstaDesk_Product_Strategy_UX_UI_Master_Report.md#s15).

## Реализованное основание

apps/mobile/src/ui/theme.js: palettes light/dark с background/surface/text/muted/
primary/border/danger и resolveTheme. kit.jsx, MoneyInput, persisted preferences
и shared/presentation существуют. Это ещё не новая semantic DS.

## Контракт постепенной реализации

- Общий packages/shared/src/design-tokens.js: primitives → semantic → component
  при необходимости. На время миграции сохраняются palettes/Button/Label adapters.
- Light/dark цвета — §15.2. До принятия проверить text/bg ≥4.5:1, strong border ≥3:1.
- Типографика display28/34, title22/28, headline18/24, body16/24, label14/20,
  caption12/16, mono15/20. Inter/JetBrains Mono требуют проверки glyph ru/kk/en,
  лицензии и native совместимости, без автоматической установки.
- Spacing4/8/12/16/20/24/32/40; radius4/8/12/16/999; mobile inset16/web24, section24.
- Buttons, inputs/search/chips/date, status/card/list/sheet/dialog/toast и
  skeleton/empty/error/offline — по CX-21, с accessibility и reduceMotion.
- AllowFontScaling, keyboard/focus; состояния retry/loading/offline; ru/kk/en,
  точные KZT и даты в timezone мастерской. Избегать одинаковых рамок и декора.
- Сначала shared primitives, затем по одному экрану. Компонентное поведение и
  screenshots/emulator/browser подтверждаются реально; непроверенное отмечается.

UI не меняет финансовые/складские инварианты, tenant isolation и серверный RBAC.
