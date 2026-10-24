# UstaDesk — Performance Audit

Commit `227f16ade84cdce891e1d779a9868d8ffeb6f1f7`, 24.10.2026. Измерения описательные: Apple M1/8 GB, Node24, PostgreSQL17 в существующем локальном Docker, одновременно работал Android emulator. Это не production SLA и не сравнение before/after исправления: приложение не менялось.

## API и PostgreSQL

Audit fixture: отдельный schema, две организации; performance rows добавлялись только в синтетическую вторую организацию. `scripts/performance.mjs` выполнял warmup +15 последовательных samples; p95 при n15 практически максимальный sample. HTTP — loopback real fetch; financial — прямой production service + real Prisma/DB. Эти два типа latency не следует напрямую сопоставлять.

| Workload | Rows | p50, ms | p95/max, ms |
|---|---:|---:|---:|
| Financial service | 0 | 4.40 | 8.46 |
| Financial service | 100 | 12.48 | 34.44 |
| Financial service | 1000 | 92.16 | 269.70 |
| HTTP workspace, page1/size20 | 100 | 6.11 | 9.79 |
| HTTP workspace, substring search | 100 | 6.26 | 7.13 |
| HTTP workspace, page40 | 100 | 5.23 | 7.75 |
| HTTP workspace, page1/size20 | 1000 | 7.51 | 10.78 |
| HTTP workspace, substring search | 1000 | 7.30 | 9.31 |
| HTTP workspace, page40 | 1000 | 5.96 | 11.42 |

На 100 rows page40 пустая: это проверка корректной границы/стоимости offset, не репрезентативная загруженная страница. HTTP query counts из отдельного benchmark-process равны 0, потому что он не инструментирует Prisma API-процесса; это **не означает нулевых SQL**.

Свежий повтор существующего task-09-03 добавил 4000 synthetic rows в другой изолированный schema. EXPLAIN: list0.159ms, search1.278ms; indexes workspace_order и issue_search используются на этом fixture. Model operations для pageSize1 и50 — `[3,3]`, без per-row N+1. Это model-operation count, не wire SQL count. Проверены stable sort при одинаковой дате, непересекающиеся страницы, tenant/assigned-technician scope, отказ pageSize1000.

Независимый EXPLAIN ANALYZE safe SELECT на 1000 rows выбрал workspace_order index с фильтрацией (а не GIN) для needle123; прошёл ~216 shared hit blocks, чтения с диска0. Это допустимый выбор planner на таком размере/селективности, не отсутствие индекса. Глубокие offsets на сотнях тысяч rows не тестировались.

## Найденные ограничения

**AUD-005:** reports/service.js загружает все tenant orders с estimates/payments/refunds/discounts/reservation operations, затем считает BigInt в JS. На 1000 rows за15 calls heap delta ~+10.2 MB; GC не контролировался, retained leak не доказан. Query count financial — 8/call при empty и13/call при nonempty fixtures; data volume всё равно растёт с историей. Reconciliation ограничивает число items, но не историю выбранного item.

Рекомендуется SQL aggregation/read model с проверкой прежней accounting model, а не добавление случайных индексов или кеша поверх неограниченной выборки. Обязательны эквивалентность денежных totals, tenant boundaries и consistency при concurrent writes.

**AUD-006:** отдельный Socket.IO server с 5 idle clients, 5.002sec после warmup, дал225 wire SQL =45 SQL/sec. Приблизительно9 SQL/client/sec. До/после event read выполняется live auth. Линейный рост соединений создаёт постоянный DB load; фактический тест1000 clients не проводился. Общий event dispatcher предпочтителен per-socket scans, но не должен ослабить revocation и RBAC.

**POT-002:** scheduled notifications обходят все organizations/items и выполняют upserts под tenant lock; worker берёт по одному inbox event и channel delivery, затем ждёт250ms. Базовый потолок одного idle worker без учёта работы — до4 таких tick/sec. Это оценка из алгоритма, не измеренный нагрузочный отказ. Нужны backlog/lock-wait benchmarks и bounded batching.

**AUD-004:** отсутствие outbox event у unassigned intake — функциональный дефект свежести, а не latency. Уже подключённый второй клиент не получает invalidation; ручной refresh работает.

## Mobile, assets и browser

- Android export прошёл: Hermes bundle ~4.4MB; это размер файла, не download time/retained heap. Первое dev Metro bundling1493modules заняло22.925sec, warm bundle128ms. Dev bundling не равно startup release APK.
- Real Expo Go55.0.7 / RN0.83.10 / API36 ARM64 execution. После reset gfx counters и четырёх tab transitions:65 rendered frames,12 janky (18.46%), p50 frame18ms, p95 32ms, p99 77ms. Выборка очень мала, включает Expo Go/debug/emulator; GPU percentile4950ms из emulator не пригоден как production GPU metric.
- `dumpsys meminfo`: PSS291786KiB (~285MiB), RSS394644KiB (~385MiB), swap PSS2235KiB. Это весь Expo Go process, не чистая память UstaDesk; repeated-run retained leak/re-render profiler не выполнен.
- Списки backend bounded; mobile выводит20 items через map/ScrollView. FlatList virtualization/перформанс бюджетного физического Android не доказаны. Фильтры и крупные формы увеличивают scroll workload (AUD-007).
- TanStack Query tenant keys, debounce350ms, abort signals, resync coalescing и listener cleanup присутствуют. Реальные network interruption/recovery и cold SecureStore restart прошли; предпочитаемые locale/theme сбросились (AUD-009).
- Фото проходят sharp normalization, max decoded dimensions2048, stripped EXIF; portal images lazy и width bounded. Реальная загрузка synthetic фото работала; массовая галерея на медленной сети не измерялась.
- Portal Vite production build прошёл: JS230.91kB (gzip74.91kB), CSS1.18kB; build566ms. Chromium390/1280 light/dark, ru/kk/en без horizontal overflow/console errors. Это не Lighthouse/Core Web Vitals на реальном мобильном интернете.

## Что измерить после исправлений

Повторить одинаковые fixtures/workloads, затем 10k/100k orders и ledger-heavy orders, concurrent users/socket fanout, worker backlog/lock waits. Для release Android — cold/warm startup, JS/UI FPS, list scrolling/font scale, memory after repeated navigation/uploads, reconnect на медленной/меняющейся сети. Не менять денежную/складскую семантику ради speedup. Основные риски и критерии fix: [ISSUES.md](ISSUES.md), очередность: [REMEDIATION_PLAN.md](REMEDIATION_PLAN.md).
