# Мобильный каркас

Текущая матрица: Expo58.0.19, Router58.0.26, React Native0.88.0 и React19.3.0.
Portal/root React DOM также19.3.0; direct root test dependencies предотвращают
вторую React instance при monorepo peer resolution (ADR-050).
[SDK58 requirements](https://docs.expo.dev/versions/v58.0.0/): Android7+,
compile SDK37/target36; iOS16.4+, Xcode26.4+. Android Expo Go58 проверяется на
owned API36 emulator. Standalone Android/iOS build и физический iOS device этим
не сертифицированы; EAS/store/production публикаций нет. Старый Go55 не подходит.

Expo Router 58: `/` — Главная (repair dashboard + health), `/orders` — Заказы,
`/customers` — Клиенты, `/stock` — Склад, `/more` — Ещё (язык и тема).
Заказы, CRM и склад используют настоящие REST endpoints; home содержит dashboard
и доступные роли отчёты. Вкладки находятся в app/(protected) и доступны после
SecureStore hydration и проверки /auth/me. /login содержит вход, регистрацию,
recovery/reset и accept нового сотрудника. Существующий пользователь принимает
приглашение в «Ещё». Там же выбор организации, сессии, OWNER приглашения/роли/
активация сотрудников, ADMINISTRATOR read-only members; TECHNICIAN без списка.
Server RBAC остаётся обязательным. Query keys включают organizationId и страницу.
При logout/switch queries отменяются и cache очищается; offline logout показывает
предупреждение о неподтверждённом отзыве. Foreground и таймер 60s проверяют /me.

`src/ui/kit.jsx` содержит Screen, Label, Button, State, Sheet; `theme.js` — light/dark,
системный выбор по умолчанию. Zustand хранит выбранные locale/theme; отдельная
версионированная SecureStore запись сохраняет только эти два поля. До первого
UI root ждёт hydration. Defaults ru/system, invalid fields отклоняются, лишние
поля/неизвестные версии не исполняются и не копируются в store. Отдельные словари
`src/i18n/{ru,kk,en}.js`. Переключение в «Ещё» обновляет вкладки, заголовки и состояния.
Записи сериализованы; ошибка чтения не перезаписывает непрочитанные настройки.
Auth/Settings показывают ошибку storage и явный retry. Session key и logout не
смешиваются с preferences. Controller/native adapter: preferences.js и
preferences-native.js; ADR-040. Все кнопки имеют минимум 48 dp.

TanStack Query владеет health-запросом: initial loading, empty, error/retry,
paused/offline, ошибка обновления кеша. Главная поддерживает pull-to-refresh.
Health key содержит API origin; бизнес-query keys включают tenant и параметры.

Orders: поиск и кнопки «Создать»/«Фильтры» закреплены над scrollable list. Статус,
приоритет, просрочка и мастер выбираются в sheet с отдельным закрытием/сбросом.
Фильтры применяются к прежнему scoped workspace API; TECHNICIAN не видит intake.
Карточка открывает обзор, затем меню разделов: статус/согласование, диагностика,
сметы, платежи (admin), запчасти, фото, журнал. Каждый раздел монтируется при первом
посещении и сохраняется скрытым; draft и оригинальный idempotency key не теряются
от переключения. «Назад»/hardware back при неподтверждённом платеже или складе
возвращает к нужному разделу и повтору. Это не persistence после process death.
Меню «Ещё» разделяет аккаунт/доступ, историю уведомлений, сканер и настройки;
Android back возвращает к меню. Role/tenant change пересоздаёт owning screen.
Сканер не сохраняет camera preview при выходе из раздела; смена вкладки закрывает
камеру и не позволяет запоздалому ответу permission request снова её открыть.

Auth/bootstrap получают реальные insets из существующего SafeAreaProvider Router;
root задаёт StatusBar по теме. Auth использует keyboard avoidance и прокрутку,
при смене login/register/recovery/reset/accept возвращается к началу формы.
Тесты реального Android/Express/PostgreSQL: tests/native/README.md; границы
проверенной матрицы — docs/audit/REMEDIATION_04.md. ADR-039.

API: `EXPO_PUBLIC_API_URL` — только HTTP(S) origin без credentials/query/path.
Default `http://localhost:3000` подходит iOS simulator и локальной разработке.
Для Android emulator: `EXPO_PUBLIC_API_URL=http://10.0.2.2:3000`.
Для устройства: LAN origin машины с API и доступным listener; секреты в EXPO_PUBLIC
не помещать. HTTP предназначен для локальной разработки; production не настроен.

Из корня с Node 24: `npm run start -w apps/mobile`.
Android export: `npm run export:android -w apps/mobile -- --output-dir ../../.local/tmp/mobile-export`.
В sandbox задать TMPDIR в `.local/tmp`, `__UNSAFE_EXPO_HOME_DIRECTORY`
в `.local/cache/expo`, `EXPO_NO_TELEMETRY=1`. Это только каталоги кеша CLI,
без изменения пользовательских настроек. Export не является проверкой на устройстве.


CX-07: «Поиск по мастерской» из Orders открывает отдельный экран с300ms debounce,
отменой старого Axios запроса и tenant/member/role cache scope. Results открывают
прежнюю карточку ремонта; CRM items раскрывают существующую history. Query хранится
в локальном Orders state при открытии/возврате из repair detail. Системный Back
использует прежний focus-aware useBackAction: закрывает search, а не переключает
вкладку на Home; в другой вкладке listener снят. Native proof и ограничения —
global-search.md/tests/native/README.md. Это не новая постоянная очередь или Router.
