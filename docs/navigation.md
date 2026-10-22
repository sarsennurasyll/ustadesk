# Мобильный каркас

Expo Router 55: `/` — Главная (реальный GET /health), `/orders` — Заказы,
`/customers` — Клиенты, `/stock` — Склад, `/more` — Ещё (язык и тема).
Заказы, клиенты и склад показывают empty и пояснение о неподключённых данных;
это ещё не бизнес-экраны. Вкладки находятся в app/(protected) и доступны после
SecureStore hydration и проверки /auth/me. /login содержит вход, регистрацию,
recovery/reset и accept нового сотрудника. Существующий пользователь принимает
приглашение в «Ещё». Там же выбор организации, сессии, OWNER приглашения/роли/
активация сотрудников, ADMINISTRATOR read-only members; TECHNICIAN без списка.
Server RBAC остаётся обязательным. Query keys включают organizationId и страницу.
При logout/switch queries отменяются и cache очищается; offline logout показывает
предупреждение о неподтверждённом отзыве. Foreground и таймер 60s проверяют /me.

`src/ui/kit.jsx` содержит Screen, Label, Button, State; `theme.js` — light/dark,
системный выбор по умолчанию. Zustand хранит только локальные настройки текущего
запуска, русский выбран по умолчанию. Отдельные словари `src/i18n/{ru,kk,en}.js`.
Переключение в «Ещё» обновляет вкладки, заголовки и состояния. Настройки пока
не сохраняются после перезапуска. Все кнопки имеют минимум 48 dp.

TanStack Query владеет health-запросом: initial loading, empty, error/retry,
paused/offline, ошибка обновления кеша. Главная поддерживает pull-to-refresh.
Health key содержит API origin; tenant keys ещё не нужны, tenant endpoints отсутствуют.

API: `EXPO_PUBLIC_API_URL` — только HTTP(S) origin без credentials/query/path.
Default `http://localhost:3000` подходит iOS simulator и локальной разработке.
Для Android emulator: `EXPO_PUBLIC_API_URL=http://10.0.2.2:3000`.
Для устройства: LAN origin машины с API и доступным listener; секреты в EXPO_PUBLIC
не помещать. HTTP предназначен для локальной разработки; production не настроен.

Из корня с Node 24: `npm run start -w apps/mobile`.
Android export: `npm run export:android -w apps/mobile -- --output-dir ../../.codex-progress/tmp/mobile-export`.
В sandbox задать TMPDIR в `.codex-progress/tmp`, `__UNSAFE_EXPO_HOME_DIRECTORY`
в `.codex-progress/cache/expo`, `EXPO_NO_TELEMETRY=1`. Это только каталоги кеша CLI,
без изменения пользовательских настроек. Export не является проверкой на устройстве.
