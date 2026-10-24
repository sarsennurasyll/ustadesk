# UstaDesk — доставка уведомлений во время обхода организаций

Дата: 2026-10-24. Продолжение POT-002, baseline840a72e. Scope — ready queue latency
при большом числе tenants; прежние bulk producers/locks/error isolation сохранены.

## Подтверждённый дефект

startNotificationWorker ожидал весь enqueueScheduledNotifications перед первым
inbox/channel claim. На1000 пустых synthetic организаций готовый100-event backlog
ждал первого committed receipt2566.77ms. Real-reader barrier в последней из трёх
организаций удерживал два готовых inbox/EMAIL на0; это не mock delivery/DB.

Четыре новых regression cases на старом коде:0 pass/4 fail. Они также показали,
что stop во время inbox мог произойти лишь после обработки всех трёх tenants,
а не первой организации. Пустая очередь вообще не проверялась до конца traversal.
Baseline reports сохранены отдельно от последующих успешных результатов.

## Исправление

scheduled.js имеет внутренний betweenTenants hook после завершения или rollback
tenant transaction. Worker выполняет здесь один обычный inbox/channel drain,
сразу разрешая следующий такой проход после progress; idle/error attempts в
пределах scan ограничены250ms. После scan прежний adaptive queue loop продолжается.
Опциональный hook не меняет поведение direct full-scan callers без него.

Доставка не держит Organization lock: NOWAIT из независимого Prisma client во
время interleaved inbox transaction успешно получает эту строку. Новых concurrent
loops/timers и nested transactions нет. Stop guards дожидаются in-flight работы,
не начинают следующий tenant/channel. Claim fault логируется фиксированным
NOTIFICATION_WORKER_FAILED, затем producer продолжает здоровые tenants.

SQL claim/lease/fencing, receipt/attempt/backoff, tenant/recipient checks, SMTP/
Expo settings, domain producers, dedup keys, migrations и REST/OpenAPI прежние.
Первая tenant error по-прежнему отклоняет scan после обхода; errors не выдаются
за успешную доставку. ADR-049 описывает tradeoffs.

## Измерения на одинаковых tenants

В каждой фазе добавлялись100 новых synthetic STATUS events на те же schemas/
tenants, без сброса старых событий. SMTP/push для workload выключены. Отдельный
Prisma observer каждые5ms читает committed receipts; timings включают задержку
наблюдения. Все100 receipts уникальны, attempts=1, все tenants посещены, ошибок
worker нет. Last-tenant read не означает момент commit последней transaction.

| Tenants | Первый receipt до → после, ms | Все100 до → после, ms | Последний tenant read до → после, ms | Worker SQL до → после |
|---|---:|---:|---:|---:|
| 1 | 38.91 →41.58 | 1326.86 →1227.67 | 10.58 →9.79 | 1806 →1806 |
| 100 | 301.50 →33.19 | 1638.94 →1133.32 | 281.19 →1123.26 | 2302 →2305 |
| 1000 | 2566.77 →42.62 | 3623.41 →1206.25 | 2541.95 →3113.68 | 6811 →6865 |

Scan дольше, потому что включает работу доставки; на1000 добавилось54 SQL из-за
idle probes во время оставшегося traversal. Это не сокращение общего SQL и не
универсальное ускорение. Выборки/индексы не менялись; дополнительного query-plan
улучшения не заявляется. Сводка: [evidence/scan-delivery.json](evidence/scan-delivery.json).
Команды: [tests/performance/README.md](../../tests/performance/README.md).

## Полный набор и изоляция acceptance

Первый full run был неуспешен: PostgreSQL server process завершился signal11
(SIGSEGV) во время migration DDL, logged statement начинается с --CreateEnum.
PostgreSQL17.11/arm64 сам выполнил recovery и вернулся в ready; контейнер не перезапускался,
OOMKilled=false. Без изменения сервера/данных выполнен новый прогон. Причина
этого единичного server crash не установлена и этим app fix не считается закрытой.
Первый отчёт142 pass/64 fail/251 pending сохранён, не заменён success.

Повтор дал456 pass/1 fail: stage-09 unknown-capability probe получил429 вместо404.
Его repairHarness использовал общую схему и один loopback tracking-ip bucket с
другими suites. Новый real current_schema regression на исходном setup упал
детерминированно (16 pass/1 fail focused). Stage-09 beforeAll теперь создаёт свою
additive private schema по прежнему portal/stage-08 pattern; ENV возвращается в
finally. Все прежние assertions сохранены. Новый case подтверждает отдельную
схему,120 реальных GET и429, persisted count>120 и активное окно. Production
limiter120/60s не менялся; bypass, удаление bucket и fake IP не применялись.

## Проверки

- **4 новых notification real DB cases**: inbox/Mailpit до последнего tenant,
  неизменный future RETRY; NOWAIT lock из другого client и stop до следующего
  tenant/channel;150 пустых tenants с time-based query budget; настоящий CHECK
  fault claim UPDATE с rollback attempts и продолжением scheduling.
- **1 новый acceptance case** сохраняет реальное public throttling в private
  schema. Focused notification suites62/62 pass; stage-09 + new notification
  regressions21/21 pass. Финальный default Vitest: **458/458 pass**,0 failed/pending,
  exit0; tests/acceptance/task include, assertions и timeouts не ослаблены.
- ESLint, Prisma validate/generate, migrate deploy новых private schemas: exit0.
  npm ls --all и npm audit --audit-level=critical: exit0; прежние3 moderate/5 high/
  0 critical не закрывались этим блоком. Android Expo export и portal Vite build:
  exit0. bash -n/Git whitespace: exit0. **208/208 automation tests pass**, включая
  mock commit/push/recovery; настоящий GitHub не использовался тестами.
- Trusted publisher сканирует actual tree/content/Gitleaks/outgoing history и
  проверяет точный remote SHA после ordinary push. PROGRESS diff исключён;
  исходные2034 runner state/evidence records и authorship attestation сохраняются.

Raw evidence: `.codex-progress/tmp/scan-delivery-20261024-lhvbnp9o/`. DB fixture
URLs/recovery logs, builds и Mailpit данные остаются ignored. Только отдельный
owned Mailpit; без внешних уведомлений, удаления данных/volumes или изменения
Skills/36 task journals/production. Failed reports сохраняются как failed.

## Ограничения

Медленный первый tenant, page read, большой fanout или SMTP по-прежнему задерживают
следующую границу. Нет независимого delivery loop или общей гарантии latency.
Это локальный synthetic workload и self-review, не production/native certification.
Единичный PostgreSQL SIGSEGV требует отдельной диагностики при повторении; после
recovery заключительный full run успешно применил migrations/restore/HTTP/DB gates.
