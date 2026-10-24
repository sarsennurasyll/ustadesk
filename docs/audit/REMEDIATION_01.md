# UstaDesk — первый блок исправлений аудита

Дата: 24.10.2026. Основание: audit commit `227f16ade84cdce891e1d779a9868d8ffeb6f1f7`.
Исправления находятся в рабочем дереве, без нового commit/push. Исторические отчёты
аудита и их evidence не переписаны; runner state и Git transaction journals не изменены.
Это локальная проверка четырёх замечаний, а не повторный полный независимый аудит
или разрешение на запуск с реальными клиентами.

## Что исправлено

| Замечание | Изменение и подтверждение |
|---|---|
| AUD-001: удаление S3 до SQL commit оставляло активные metadata без файла | Logical revoke, audit и уникальное задание AttachmentDeletion сохраняются одной SQL-транзакцией. Worker удаляет bytes после commit, использует SKIP LOCKED, lease token, backoff и максимум 5 попыток. Проверены реальный SQL abort, повторный DELETE, competing consumers, crash между S3 delete/ack и продолжение с другой DB connection, stale lease, S3 outage и tenant FK/ACL. |
| AUD-002: SMTP outage раскрывал существование email | Lookup, выпуск reset token и SMTP вынесены из HTTP response path. Known/unknown получают одинаковый 202 accepted, включая SMTP outage; unconfigured/переполнение очереди одинаковы для любого email. Недоставленный reset отзывается; в operational log только безопасный код. Проверены реальный connection refused, управляемое зависание адаптера и healthy reset/refresh lifecycle. |
| AUD-003: неверный JWT secret допускал запуск зелёного health | parseEnv требует JWT_ACCESS_SECRET длиной не менее 32 символов до создания Prisma/listener. HTTP и Socket.IO используют проверенное значение. Проверены отсутствующее/короткое значение, отказ startServer и отсутствие введённого значения в ошибке. |
| AUD-004: новый неназначенный заказ не обновлял соседний клиент | Socket poll читает committed bounded intake projection в tenant/assigned scope и отправляет repairs invalidation без фиктивного inbox event. Реальные owner/admin sockets получают hint, второй клиент перечитывает REST через QueryObserver, technician/foreign tenant его не получают. Rollback не создаёт hint; повторный poll подавляет дубликат. |

Решения и ограничения: ADR-034/035/036 в `docs/DECISIONS.md`.

## Изменённые части

- `services/api/src/modules/attachments/service.js`, новый `deletion-worker.js`,
  Prisma schema и **новая additive migration** `202610240024_attachment_deletions`.
  Прежние применённые миграции не менялись.
- `services/api/src/modules/auth/{service,routes}.js`, `app.js`, `config.js`,
  `server.js`: accepted recovery queue, drain при shutdown, startup validation и worker lifecycle.
- `services/api/src/modules/synchronization/socket.js`: intake hints с повторной
  проверкой credentials после чтения и независимыми ключами dedup.
- `tests/integration/audit-remediation.test.js`: 10 новых поведенческих тестов.
  Связанные прежние тесты обновлены для асинхронного recovery и physical deletion;
  проверка настоящего письма/одноразового token и прежние assertions сохранены.
  Fixture 04-03 изолирована от фонового worker другого test suite.
- OpenAPI, auth/sync/operations/ERD, API contracts, architecture/context/module map
  и соответствующие stage docs описывают фактическое новое поведение.

## Фактические проверки

Node 24 LTS; существующие локальные PostgreSQL 17 и private S3. Только синтетические
данные и новые test_run schemas, без reset/очистки прежних данных.

| Проверка | Результат |
|---|---|
| Полный `npm test -- --maxWorkers=2` | **365/365 passed, 0 failed, 0 pending**, exit 0; 60.0 s. SMTP — отдельный настоящий Mailpit v1.24.2 с настройками по умолчанию, динамические loopback ports. |
| Новые regressions на исходных четырёх модулях из Git HEAD | Выбранные 6/6 намеренно падают на исходных дефектах; source files не перезаписывались, использован временный Vite load override. Остальные 4 случая не выбирались для этого отдельного baseline experiment. |
| Новые regressions после исправления | Все 10 проходят в полном наборе; PostgreSQL/HTTP/S3 реальные, mock только на границах внешнего transport failure/stall. |
| Automation unittest | **188/188**, exit 0, 81.595 s; включая mock Git remote/recovery, без настоящей публикации. |
| ESLint | `npm run lint`, exit 0, max-warnings=0. |
| Prisma validate / generate | Оба exit 0; 23 migrations применены к новым изолированным test schemas во время реальных integration tests. |
| Независимая SQL policy | `verify.assert_safe_migrations` пропускает все 23 migration files; verifier не изменён. |
| Android Hermes export / customer portal build | Оба exit 0; outputs только в ignored remediation tmp. Это сборки, не новый device/UI audit. |
| Bash / diff / OpenAPI syntax | `bash -n auto-codex.sh`, `git diff --check`, JSON parse — exit 0. |
| Secrets scan | Gitleaks с существующей конфигурацией: 416 tracked/untracked source и audit files, 0 findings, exit 0; без allowlist/baseline исключений. Ignored runtime ENV/логи/БД не публикуются. |
| Защищённые исходники конфигурации | 54 tracked protected files совпадают с baseline, включая уже изменённый до аудита PROGRESS.md; HEAD прежний. |

Сырые приватные журналы: `.codex-progress/tmp/remediation-20261024/`.
Основные: `verified-tests.json`, `verified-tests-result.json`, `automation-tests.log`,
`build-checks.json`, `regressions-before.json`, `protected-check.json`.
Эти журналы, runtime ENV, тестовые tokens и локальные БД не предназначены для Git.

## Отдельный сбой исходного Mailpit

Первоначальный полный прогон со штатным SMTP endpoint: **363/365**, два сбоя
почтовых тестов. Ошибка первого SMTP send в каждом из двух suites воспроизведена
отдельно: TCP established примерно за 5 ms, затем `ETIMEDOUT`, `CONN`,
`GREETING_TIMEOUT` примерно через 3000 ms. Это не доказательство неисправного
recovery token lifecycle: последующие письма тех же suites доставлялись.

Отдельный Mailpit того же image с **настройками по умолчанию** дал 22/22 почтовых
теста и затем полный 365/365. Дополнительная проба с `--smtp-disable-rdns` тоже
дала 22/22, но причинную связь с rDNS это не доказывает: default control также
успешен. Точная причина задержки в исходном экземпляре пока не установлена.
Сохранены `smtp-focused.log`, `smtp-phases.log`, `smtp-greeting-comparison.json`,
`control-mail-tests.json`, `bounded-tests.json`. События SMTP_PHASE/SMTP_DIAG
содержат только время/фазу/код; полные test logs остаются приватными.

Штатный Mailpit, его настройки и данные не перезапускались/не очищались.
Production mail adapter, его timeout и обязательные assertions не ослаблялись.
Зелёный прогон на отдельной fixture **не означает**, что исходный SMTP endpoint
исправлен или что ночной runner теперь гарантированно пройдёт его проверки.

## Ограничения и следующий шаг

1. Перед запуском новой API-версии нужна штатная backup/migrate-deploy процедура
   для новой additive migration. В этом блоке постоянная development/production
   БД не мигрировалась, только новые изолированные test schemas.
2. Уже выданный presigned URL действует до удаления bytes либо прежнего TTL <=60s.
   DEAD deletion jobs требуют мониторинга/контролируемого разбора. Исторические
   active metadata с уже потерянными bytes автоматически не восстанавливаются.
3. Recovery queue ограничена 64 pending на auth router и хранится в памяти.
   Graceful shutdown ждёт её; crash может потерять принятое обращение, нужен retry.
   Raw reset token не записывается в durable outbox. 202 не обещает доставку.
4. Intake hints ограничены последними 100 записями; REST/reconnect остаётся
   источником истины. Один дополнительный query на socket poll увеличивает нагрузку;
   AUD-006 о per-socket polling остаётся открытым, capacity заново не измерена.
5. Остальные замечания первоначального аудита остаются в прежнем плане. Следующий
   небольшой блок: OpenAPI route parity и dependency peer hygiene (AUD-013/012).
   Сбой штатного SMTP endpoint требует отдельного инфраструктурного разбора до
   уверенного возобновления ночного runner. Автоматизация здесь не запускалась.

Публикация, изменение Git journals и формальное закрытие findings новым reviewed
commit SHA не выполнялись; эти изменения ещё требуют штатного review/publication.
