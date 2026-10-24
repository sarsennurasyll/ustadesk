# UstaDesk — независимая оценка тестов

Commit `227f16ade84cdce891e1d779a9868d8ffeb6f1f7`. Исходные тесты не ослаблялись и не переписывались. Проверки выполнены заново, прежним PASS не доверяли.

## Фактические результаты

- Vitest: **77 файлов,355 tests passed,0 failed,0 pending**, процесс exit0, ~58.6sec wall time. Все36task suites и9stage suites включены; acceptance stage totals 4/14/10/14/12/20/11/15/16. Test-case count не равен количеству assertions.
- Automation unittest: **188/188**, exit0,76.7sec. Временные mock/local Git remotes, никакой публикации в настоящий GitHub.
- ESLint исходного проекта: exit0; Prisma validate: exit0; Expo install --check: exit0.
- Vite build и Android Hermes export: exit0. Native launch, браузер и DB/S3 restore проверялись сверх export.
- Independent business-flow:78 HTTP assertions,18 PDF bytes/hash checks, real Mailpit invitations и DB/S3.
- Дополнительно14 security/reliability assertions,5 reliability probes, API88method/path unauth/invalid + unsupported PUT sweep, real unavailable DB и реальные restart/network probes.
- Browser23 checks, axe6views ×24 passed checks/0 violations, native сценарии и PNG. Эти проверки не включаются задним числом в число355.

## Coverage V8

Provider `@vitest/coverage-v8@4.1.12` установлен только в ignored audit cache; app package.json/lockfile не менялись. Включены `services/api/src/**`, `apps/mobile/src/**`, `apps/mobile/app/**`, `apps/customer-web/src/**`, `packages/shared/src/**`, в том числе unexecuted source files.100 source records в валидном отчёте.

| Scope | Lines | Statements | Functions | Branches |
|---|---:|---:|---:|---:|
| Все app source | 73.42% | 66.60% | 53.36% | 53.00% |
| API,50 files | 99.27% | 96.32% | 97.73% | 92.74% |
| Mobile,41 files | 24.75% | 20.98% | 13.03% | 18.00% |
| Customer web,7 files | 26.25% | 15.60% | 21.43% | 23.66% |
| Shared,2 files | 100% | 100% | 100% | 100% |

Это coverage существующих Node Vitest tests, не инструментированного Android/Chromium execution и не coverage Python runner. Из-за compact multi-statement source lines нельзя считать высокий line coverage равным полноте поведения. Branch coverage важнее, но тоже не доказывает tenant correctness.

Первая попытка custom provider не разрешилась в workers: ERR_MODULE_NOT_FOUND, её0% **невалидны**. После audit-only Node resolver hook и повторного полного прогона provider отработал с exit0. Первоначальный log сохранён отдельно; приложение ради tooling не менялось.

## Что проверяют существующие suites

| Требование | Представительные suites | Реальность проверки / пробел |
|---|---|---|
| Auth/refresh/recovery/invitations | stage02, task02-01…04, task09-02 | Real Express/Prisma и локальный Mailpit; hashing, replay, token expiry/roles; SMTP oracle не был обнаружен |
| CRM/device tenant graph | stage03, task03-01…04 | Real DB FK, CRUD/search/archive/history, negative scope; native forms mostly models/contracts |
| Intake/workflow/history | stage04, task04-01…04, task09-01 | DB counters/idempotency/status locks/public/private journal; unassigned intake sync gap пропущен |
| Diagnosis/estimate/decision | stage05, task05-01…04 | Persisted versions/totals/capability, explicit consent/retry; не полный browser form workflow |
| Stock/money/reports | stage06, task06-01…04, task09-01 | Real transactions, last-unit races, duplicate keys/refunds/reconciliation; scaling истории отчёта не ограничено |
| S3/PDF/portal/QR | stage07, task04-03, task07-01…04 | Real storage, PDF parsing/fonts/QR decode/private ACL; S3 deletion abort window и согласованный backup не покрыты |
| Inbox/delivery/socket/resync | stage08, task08-01…04 | Real DB leases/fencing/retries, Mailpit, actual socket tests, controller cache tests; не все domain mutations порождают events |
| Security/performance/operations | task09-01…04, stage09 | XSS SSR, header/log redaction, real EXPLAIN4000rows, new-DB restore; не exhaustive penetration/release-device test |

Исследованы assertions и mocks: найден один test transport stub для SMTP failure в notification-adapters, допустимая внешняя граница; массовых mocked Prisma/HTTP «success» и skip/todo в выполненных355 не найдено. Есть injected clients/clocks/stores для unit-проверок; они не заменяют реальную БД. Проверки строк в PDF/SSR проверяют содержимое результата, а не только существование файла. Static contract/helper tests не подтверждают визуальный UX — именно поэтому выполнены отдельные native/browser checks.

## Bounded mutation experiment

`scripts/mutations.mjs` загружает изменённый source **только в памяти Vite plugin**, файл приложения на диске не трогает. Для каждого mutant выполняются существующие unit workflow/payments + task04-02/task06-03 (13 tests). Это не полный mutation score проекта.

| Mutant | Нарушение | Failed tests | Результат |
|---|---|---:|---|
| M1 | Убрана Technician transition restriction | 2 | Killed |
| M2 | Убрана обязательная причина возврата | 2 | Killed |
| M3 | Убран expectedStatus conflict | 1 | Killed |
| M4 | Refund складывается с paid вместо вычитания | 4 | Killed |
| M5 | Discount увеличивает цену | 3 | Killed |

5/5 meaningful mutants обнаружены; их exit1 — ожидаемый успешный результат эксперимента, не исходные regression failures. Эквивалентные mutants не использовались. Это положительное доказательство качества финансовых/workflow assertions, без экстраполяции на UI/весь репозиторий.

## Ошибки проверок и tooling

Реальные исходные regression tests не падали. `npm audit` exit1 — незакрытые advisories; `npm ls` exit1 — invalid AJV peer. Отдельный manifests/lockfile ci dry-run прошёл, полноценный новый npm ci не выполнялся. Initial audit helper assumptions (invitation accept201 вместо200, document objectKey вместо storageKey, Expo export с неверным positional arg, английский label Logout вместо Sign out) исправлены **в audit helpers**, не в приложении. Первая emulator software-GPU попытка — environment failure. Эти попытки не выдаются за продуктовые дефекты или PASS. Финальный Gitleaks дополнительно принял6SHA-256 значений filename→hash manifest за generic API keys; значения сверены с digest локальных артефактов. Manifest переведён в стандартные records path/sha256, без allowlist/ослабления scanner; повтор дал0leaks.

## Что добавить в первую очередь

1. Регрессии AUD-001/002/003 и two-client intake invalidation AUD-004.
2. Browser interaction suites tracking/approval: expiry/revocation/offline/5xx/retry и once-only consent.
3. Native smoke: login/role restrictions/CRM/intake/repair/payment, keyboard и cold-start preferences.
4. DB+S3 backup/restore с active writes/partial failure, worker backlog и mixed authorization races.
5. Отдельная clean install, release build/device checks и dependency gate выше текущего critical-only threshold с обоснованными исключениями.

Evidence paths и безопасные условия повторения описаны в [FULL_AUDIT_REPORT.md](FULL_AUDIT_REPORT.md). Исторические результаты сохранены локально; `.codex-progress/tmp/audit-20261024/private-fixture.json`, ENV и dumps не предназначены для публикации.
