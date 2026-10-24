# UstaDesk — независимый Full-Stack Audit

**Вердикт:** основное серверное ядро и полный ремонтный цикл работают на синтетических данных. Приложение запускается на Android emulator и portal работает в реальном браузере. Это функциональный MVP для демонстрации; **пилот с реальными клиентскими данными на проверенном commit пока не рекомендован**. Подтверждены consistency/security/realtime/UI дефекты и остаются release/operational gates. Critical или доказанного cross-tenant обхода в выполненных проверках не найдено; стопроцентная безопасность не заявляется.

## Объект и сохранность

- Commit: **`227f16ade84cdce891e1d779a9868d8ffeb6f1f7`**, branch `codex/ustadesk-development`, 24.10.2026, macOS Apple M1/8GB, Node24.
- Runner показывал36/36 completed/remote-confirmed. Автоматизация разработки не запускалась. Git commit/push/merge/reset, deployment и store publishing не выполнялись.
- До аудита уже был изменён `PROGRESS.md`. Его содержимое сохранено. SHA-256 всех tracked files сравнивается с начальным baseline; audited application/automation/configuration остались неизменными. Новые результаты находятся только в `docs/audit/` и ignored audit cache/tmp.
- Использованы выделенные additive test schemas, новые synthetic organizations и private audit S3 buckets. Существующие development/test данные, volumes и контейнеры не удалялись. Local Mailpit, никаких внешних уведомлений/онлайн-платежей.
- Изучены AGENTS, plan/progress/context/module map, product specification, architecture/API/security/pilot/operations, schema/migrations, client/server modules и результаты/структура всех suites. Предыдущие PASS не приняты без повторного выполнения.

## Что реально запускалось

| Проверка | Результат |
|---|---|
| Полный существующий Vitest | **355/355**,77files,0failed/0pending, exit0 |
| Automation unittest | **188/188**, exit0; local mock Git remotes, без настоящего push |
| ESLint / Prisma validate / Expo dependency check | exit0; финальный lint включает audit helpers |
| Android Hermes export / portal production build | exit0, bundle4.4MB / portal JS230.91kB,gzip74.91kB |
| Independent real HTTP business-flow |78 assertions, real DB/Mailpit/S3;18 PDF |
| API route inventory |88 registered method/path pairs;88 documented operations,85 совпали; unauth/invalid + unsupported PUT sweep без unexpected5xx |
| Adversarial security/reliability | JWT/refresh/SQLi/private S3/role/tenant checks, воспроизведение3defects; socket room/write denial |
| Concurrency/lost response | Last-unit201/409; платеж после потери ответа — одна ledger запись, payload conflict409 |
| Actual API process restart | История/ledger/counts сохранились, старая действующая сессия авторизуется |
| Real unavailable DB | Health503, authenticated request500 с безопасным error envelope |
| PostgreSQL + S3 restore | Новая DB и новый private bucket;18documents+2photos,20 reference/hash checks; ACL+PDF download через restored data |
| Real Chromium |23 checks,390/1280px,light/dark,ru/kk/en; consent/offline/invalid capability, screenshots |
| Browser axe |6tracking views,0violations,24passed checks/view,0incomplete; не полная accessibility certification |
| Android runtime | Read-only API36 ARM64 Pixel_6 +Expo Go55.0.7; реальные login3roles, forms/tabs/данные/theme/locale/restart/network |
| PDF visual |18real PDF Poppler renders, contact sheet + крупный DELIVERY-kk осмотр |
| V8 coverage | API lines99.27%/branches92.74%; mobile24.75%/18%; portal26.25%/23.66% |
| Scoped mutation testing |5/5 in-memory workflow/money mutants killed; production source не менялся |
| Dependency audit / npm tree | audit exit1:0critical/8high/3moderate; npm ls exit1:invalid AJV peer |
| Gitleaks history |36commits,~2.87MB,0leaks,exit0 |
| Bash syntax |`bash -n auto-codex.sh`, exit0 |

Числа разных проверок не суммируются в «общее число тестов»: HTTP assertions, axe rules, test cases и mutation failures имеют разный смысл.

## Архитектура и database

Monorepo соответствует accepted stack: JavaScript/JSX, Expo Router/Query/Zustand/RHF/Zod mobile, Express/Prisma/PostgreSQL API, Vite customer portal, shared contracts. UI и HTTP wrappers отделены от business services; financialBalance переиспользуется, PostgreSQL остаётся source of truth. REST authoritative, socket — invalidation hints.

Проверено35Prisma models и22migration files. Tenant-sensitive relations используют composite organization keys; money Decimal(16,0)/BigInt, ledger и request-key unique constraints, stock operations под locks. Customer/device FK запрещают cross-tenant links; status transitions/versioned estimates/capability decisions и stock/payment invariants проверены на реальной БД. Row-level PostgreSQL RLS не используется: защита опирается на сервисные scopes и FK. Это accepted design, а не автоматически дефект.

Static relative-import graph:99source files,196edges,0cycles,0unresolved relative imports. Проверка не охватывает все package/dynamic/native edges. Модули достаточно небольшие, но сильно сжаты: inventory screen около9.4KB/65lines, repair workplace около6.6KB/59lines с множеством форм. Это ухудшает reviewability и усиливает UX-связность; глобальный rewrite не нужен.

Основные ограничения роста: financial full-history materialization (AUD-005), per-socket DB polling (AUD-006), scheduled tenant scan/lock и bounded worker throughput (POT-002). Workspace пагинация/поиск на4000rows работают с индексами и постоянным model-operation count. Проблемы документации: три OpenAPI paths без `/api/v1`, stale ранние statements в API-contract (AUD-013). Действующие клиентские callers используют верные paths; приложение не ломалось только из-за этих stale docs.

## Сквозной бизнес-цикл

Независимый `scripts/business-flow.mjs` через реальный loopback HTTP выполнил:

| Шаг | Положительное доказательство | Отрицательное/инвариант |
|---|---|---|
| 1–2 | Регистрация2owners/organizations; приглашены admin/technician, токены получены из Mailpit | Technician management denied; session/role suites повторены |
| 3–5 | Admin создал synthetic customer, laptop device, intake с assigned technician | Foreign repair404, anonymous401, premature DELIVERED409 |
| 6–7 | DIAGNOSIS, диагностическая запись, estimate labor+part | Version/status/money constraints в stage05 и task suites |
| 8 | Read-only approval GET, отдельный explicit decision | GET не принимает решение, browser checkbox/POST once, reload без повтора |
| 9 | Receipt1, reservation, IN_REPAIR, consume | Второе резервирование409; отдельная HTTP race201/409 |
| 10 | Public work, QUALITY_CHECK, READY | Role/transition/reason/stale-status suites и mutants |
| 11 | Partial payments, discount, refund, top-up KASPI_MANUAL | Exact replay same ID; changed payload409; Technician403 |
| 12–13 |6PDF types×3locales, explicit file visibility, protected tracking portal | Private note sentinel отсутствует; foreign nested reads/writes404 |
| 14–15 | DELIVERED, reports/reconciliation | Revenue500000tiyn, parts cost100000, gross profit400000, debt0; stock reconciled |

Суммы относятся к сохранённому business-flow snapshot до последующих isolated reliability fixtures. Более поздний native report включает дополнительный тестовый payment — это не расхождение бухгалтерии. Полный положительный цикл **в каждой из двух организаций** отдельно выполнен повторным существующим task09-01 на реальной БД, с reciprocal foreign denial и ссылками, отозванными после проверки. Независимый helper сверх него проверил полный primary lifecycle и cross-tenant negatives; не выдаётся за два независимых native lifecycle.

## Дефекты и ограничения

Подробный реестр с severity/source lines/repro/expected/actual/impact/fix/validation: [ISSUES.md](ISSUES.md).

- AUD-001: S3 delete может завершиться до SQL abort, оставляя active photo metadata без bytes.
- AUD-002: SMTP outage даёт разный recovery status для known/unknown email.
- AUD-003: непригодный JWT secret не блокирует startup configuration, health200/login500.
- AUD-004: unassigned intake не создаёт event, online второй клиент не обновляет список.
- AUD-005/006: измеренные full-history report growth и idle socket SQL load.
- AUD-007/008: перегруженная mobile navigation и status-bar overlap auth screens.
- AUD-009/010: несохранённые preferences и технические date/enum values в UI.
- AUD-011/012/013: unresolved dependency advisories, invalid AJV peer, три неверных OpenAPI URL.
- GAP-001: backend coverage существенно выше UI;355PASS не означают полное поведенческое покрытие экранов.

13подтверждённых замечаний разного типа и1измеренный test gap. 4Potential Issues выделены отдельно; их нельзя считать доказанными exploit. Указанная Medium severity не отменяет необходимости закрыть consistency/security/operational blockers перед реальными данными.

## Что падало

Исходные355tests и188automation tests не упали. Audit/npm-ls завершились exit1 по реальным findings.5mutation runs намеренно упали на assertions и тем подтвердили чувствительность tests.

Первая coverage попытка имела provider-resolution error; её0% невалидны. После audit-only resolver hook полный coverage run завершился exit0. Software-GPU emulator дал системный ANR; host-GPU повтор работал. Ошибки первоначальных audit helper assumptions/CLI arguments исправлялись только в helper files; не объявлены product defects. Expo Go cold launcher сначала показал Android Home; повторный deep-link launch восстановил protected identity. Standalone startup этим не подтверждается.

## Readiness

**Готово для локальной демонстрации:** организация/роли, CRM/device/intake, diagnosis/versioned estimate/explicit consent, workflow/history, stock/concurrency/idempotent money,18PDF/QR/private files, portal и local inbox/SMTP. Нативное исполнение подтверждено, а не выведено из export.

**Работает частично:** realtime invalidation, mobile UX/localization/persistence, масштабирование reports/socket/worker и эксплуатационная готовность backup/readiness/dependencies. Expo push и WhatsApp — unconfigured/link-only; Kaspi — ручной учёт. Внешняя отправка, дополнительная identity verification и юридическая electronic signature не заявляются.

**Не проверено на release/реальном Android:** signed standalone preview APK, camera/gallery/QR hardware flow, permissions denial/retry, cutout/font scale/TalkBack, access-expiry в длительной native сессии, background/network switching, бюджетное устройство и длительный retained-memory профиль. iOS/production/VPS/TLS/store не тестировались и не развёртывались.

**До реальных клиентов:** исправить AUD-001/002/003/004/008, привести contracts/dependency decisions в порядок, пройти release Android gate и согласованный защищённый backup/restore/RPO/RTO. Навигацию AUD-007 довести до рабочего пилотного сценария. Оптимизации capacity выполнять по измерениям. Последовательность и критерии: [REMEDIATION_PLAN.md](REMEDIATION_PLAN.md).

## Отчёты и evidence

- [Security](SECURITY_AUDIT.md): trust boundaries и все11dependency findings с reachability/primary advisories.
- [UI/UX](UI_UX_AUDIT.md): реальные Android/browser/PDF screenshots и пределы native проверки.
- [Performance](PERFORMANCE_AUDIT.md): workloads, p50/p95, SQL/memory/frame metrics и ограничения измерений.
- [Test coverage](TEST_COVERAGE.md): повторный прогон, coverage, mutation experiment и пробелы.
- [Issues](ISSUES.md), [Remediation](REMEDIATION_PLAN.md).

Безопасные summaries — `docs/audit/evidence/*.json`. Полные локальные журналы: `.codex-progress/tmp/audit-20261024/`; они не предназначены для Git или внешней отправки. Там есть `tests.json`, tests/automation logs, valid coverage, browser/native hierarchy, DB/S3 restore и mutation logs. ENV, private-fixture.json, токены и dumps не публиковать.

Audit-only scripts сохранены в `docs/audit/scripts/`. Они читают существующий runtime.env в памяти, создают/используют только выделенный synthetic schema и audit buckets. Повтор требует **нового** evidence каталога/собственных schema и портов; не запускать helper автоматически против чужого server.json. Historical outputs не следует перезаписывать. Пользователю не требуется запускать их для получения текущих результатов.

При завершении отозвана использованная tracking capability (включая QR на screenshots), остановлены только собственные audit API/Metro/Vite/emulator. Изначальные4Docker-сервиса и все volumes сохранены. Новые synthetic schemas/restore databases/private buckets/archives оставлены для диагностики; очистка/retention — отдельная операция без удаления текущих данных.
