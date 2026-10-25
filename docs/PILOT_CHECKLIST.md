# UstaDesk — готовность к пилоту

Локальные автоматические проверки не означают разрешение production запуска.
Фактический результат текущего прогона: docs/stages/09.md; актуальные gates — scripts/quality/check.py.

## Автоматизированное покрытие

- Две организации: сотрудник/клиент/устройство → приём/назначение → диагностика →
  смета/явное согласие → резерв/списание → оплата/PDF/tracking/выдача (09-01).
- Отмена с резервом, возвраты, потеря ответа и idempotent payment replay;
  tenant/RBAC, refresh reuse, лимиты, input/file ACL, логи, CORS/headers и сокеты
  (09-02 и сохранённые suites; security self-review не независимый аудит).
- Список/search/pagination EXPLAIN, query count, tenant Query cache/error/resync
  (09-03). Замеры одиночные локальные, не SLA и не Android render profiling.
- pg_dump/pg_restore синтетической schema в новую локальную DB, реальные строки,
  FK/unique и восстановленная авторизация (09-04). S3 backup этим не проверяется.
- Полные прежние task/stage suites, unit/integration, независимые HTTP probes,
  Prisma/additive migrations, safe-artifacts, lint, Expo export, Vite build,
  critical dependency audit проверяет scripts/quality/check.py. Нет пропусков или ложного success
  при недоступности registry. CI ограничен checks/build, GitHub run ещё не наблюдался.

## Открытые manual/device/native проверки и блокеры

- [ ] Android emulator/device: полный сценарий OWNER/ADMINISTRATOR/TECHNICIAN,
  ru/kk/en, light/dark, loading/empty/error/offline, клавиатура и доступность.
- [ ] Budget Android: render frequency, image compression latency/memory,
  длинные списки и pagination, reconnect при реальной смене Wi-Fi/mobile,
  foreground/background, SecureStore и истечение/отзыв сессии.
- [ ] Camera/ImagePicker permissions, QR, upload/download на устройстве;
  Expo export не проверяет native permissions или release binary.
- [ ] Визуально проверить все шесть PDF ru/kk/en, шрифты, переносы, длинные поля,
  печать/подписи, QR, юридические реквизиты; автоматические byte/text checks
  не заменяют просмотр и согласование документов.
- [ ] Browser/mobile portal на реальных устройствах: tracking, fragment approval,
  согласие только явным действием, отзыв/expiry, UX ошибок.
- [ ] Остаточные high/moderate dependency findings: docs/SECURITY.md;
  принять решение/устранить перед пилотом, полный audit не объявлен чистым.
- [ ] Назначить операторов, роли, обучение, поддержку, retention и процедуру доступа
  к устройствам без хранения пароля; согласовать обработку персональных данных.
- [ ] Согласованный DB + S3 backup, encrypted off-host copy, RPO/RTO и реальный
  restore объектов с SHA-256; текущий drill восстанавливает только DB.
- [ ] VPS/TLS/domain/firewall/secrets/monitoring/capacity и production recovery.
  Здесь не развёрнуты и не проверены. CREATE INDEX требует окна обслуживания.
- [ ] External email/Expo/WhatsApp: поставщики/согласия/credentials/доставка/отказы.
  Сейчас Mailpit local, Expo UNCONFIGURED, WhatsApp link-only. Kaspi manual,
  автоматический платёж не реализован и не должен заявляться.
- [ ] Native preview/release/store: Android SDK/emulator availability, подпись,
  release build и store review. EAS upload, публикация и deployment не выполнялись.
- [ ] После разрешённого обычного push проверить GitHub CI run; до этого workflow
  проверен локально по командам, без утверждения об удалённом success.

Пилот остаётся условным до закрытия перечисленных применимых блокеров владельцем.
