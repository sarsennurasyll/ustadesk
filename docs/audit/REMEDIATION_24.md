# UstaDesk — доступ к файлам после S3 и ожидания БД

25.10.2026, baseline7cb1df76ad7755b3d63c7930d7bdc1c602f4575d. Scope: private
attachment upload/revoke/sign и PDF create/retry/download. Прежние schema, storage,
PDF renderer и public portal не заменяются. ADR-059.

## Причина и доказательства

- Interactive photo writes и PDF persistence вызывали auth через root client,
  ожидая второе соединение. При pool1 получались P2028/HTTP500. Photo snapshot
  unassignment давал P2010/database40001 на Repair lock вместо scoped404.
- PDF persistence проверял admin до Organization wait. Logout, deactivation или
  downgrade за время ожидания не мешали201; это сохранённый Document/audit, не
  только чтение. Snapshot connection default также не спасал от stale grant.
- Photo sign проверял ACL до асинхронного bucket setup; после ожидания новый URL
  всё ещё возвращался200 после logout/inactive/unassignment/logical revoke.
- PDF download проверял admin до S3 GET; logout/inactive/downgrade во время GET
  всё ещё давали200 PDF. Audit INSERT отдельно мог ждать Repair FK lock и затем
  возвращать PDF с прежним доступом. Одного recheck перед INSERT недостаточно.
- Сохранённый PDF receipt возвращался из snapshot capture без повторной проверки
  session/admin, если доступ отозван во время этого чтения.

Полный baseline38 cases: **23 fail,15 pass**,0 pending. Failures:3 pool1 writes,
4 queued PDF create (включая snapshot downgrade),2 photo snapshot waits,4 photo
URL release,3 PDF GET,1 photo post-PUT unassignment с pool1,3 saved-PDF retries и
3 delayed download-audit cases. Post-PUT unassignment baseline был P2028/500, а
не доказанный unauthorized upload. Receipt/sign/download failures также нельзя
называть созданием новых Document rows. Baseline verbose сохраняет actual error
codes; final tests требуют пустой recorder, а не сокрытие SQL ошибки за404.

## Изменения

Photo scope использует переданный DB client для auth и сверяет исходный member/
tenant; membership связывает пользователя с проверяемой JWT session. Upload и
revoke root transactions явно ReadCommitted, после tenant-scoped Repair lock
проверяется актуальный доступ. Assigned TECHNICIAN остаётся разрешён; immutable
upload retry/fingerprint и atomic revoke/audit/deletion job сохранены.

После storage.sign второй lookup повторно проверяет live session/tenant/assignment
и non-revoked attachment до выдачи URL. Уже выданная ссылка живёт прежние60s или
до физического удаления bytes; логический revoke не обещает мгновенный отзыв
ранее переданной S3 capability. Неизданный результат подписи не возвращается
при отказе. Никакого отключения bucket policy/MIME/size/integrity checks.

PDF capture получает transaction-bound auth и fresh check после capture до
receipt/rendering. Final persistence в ReadCommitted повторяет pinned admin check
после Organization wait до lookup/replay/insert. Capture остаётся RepeatableRead;
snapshot/bytes не меняются после создания. Прежняя компенсация удаляет только
новый проигравший/отклонённый candidate, не сохранённый файл или volume.

PDF download получает bytes и проверяет SHA-256 вне SQL; короткая ReadCommitted
transaction проверяет pinned admin scope до и после audit INSERT. При потере
доступа за время FK wait audit откатывается, service не возвращает bytes. Нет
новых explicit locks/пула/таймаутов/global DB settings, SQL не охватывает S3 или
PDF rendering. Final admission не обещает отмену более поздней HTTP передачи.
Wire fields/codes, ru/kk/en/UI, immutable snapshots, durable deletion и orphan
crash window прежние. Документация исправляет старое описание DELETE retry404:
реальный действующий контракт с ADR-034 — повторный200 receipt.

## Регрессии

`tests/integration/file-access-race.test.js`:38 actual HTTP/PostgreSQL/S3 cases.

- Три writes/retries и foreign denials на pool1 (6).
- Три writes после queued logout/deactivation/downgrade (9); assigned technician
  сохраняет фото-доступ, PDF по-прежнему admin-only.
- Photo snapshot unassignment (2), PDF snapshot downgrade (1).
- Photo URL после real S3 HEAD/setup wait и4 invalidations.
- PDF bytes после real S3 GET и3 invalidations; authorized slow sign/GET (2).
- PDF/photo post-PUT rejection и candidate404 через real signed GET (5).
- Saved PDF receipt после capture invalidation (3), FK-wait audit rollback (3).

Proxy bound только127.0.0.1; upstream проверен loopback HTTP. Он пересылает
исходный signed method/path/headers/body в настоящий S3 и задерживает только
выбранный2xx response. Нет mocked storage/DB/auth, synthetic success или внешней
передачи. Headers/credentials/URL capabilities не логируются. Синтетические
example.test actors используют настоящий login; тесты имеют fresh additive schema
на dedicated loopback ustadesk_test. Barriers задерживают настоящий SQL владельца,
pg_stat_activity/pg_blocking_pids подтверждают exact writer wait. Проверяются
persisted rows/assignment/counts, audit rollback, durable deletion job и private
byte/URL denial. Позитивные tests реально получают JPEG/PDF и прежний60s TTL.

Raw evidence: `.codex-progress/tmp/file-access-20261025-bc74nri5/`; public summary:
`evidence/file-access-race.json`. Исходные2034 runner records/journals/attestation
и pre-existing PROGRESS diff сохраняются, состояния задач не переписываются.

## Ограничения

Late revoke после final admission не отменяет допущенный response. Прежние
presigned URLs и crash orphan window сохраняются; это не реализация GC. Другие
module helpers требуют отдельной проверки. Vendor Zod3/node-forge High, PostgreSQL
SIGSEGV и прежний supervisor EPERM остаются открытыми; protected runner/tests
не меняются. Нет новых native/device/production checks, внешней доставки или
запуска ночной разработки. Trusted publisher использует новый audit transaction,
content/history/Gitleaks и подтверждает exact SHA remote.

## Фактические gates

- **697/697 Vitest pass**,0 failed/pending; все38 новых cases pass.
- Focused new suite + task04-03/07-02: **46/46 pass**,0 pending.
- **208/208 automation tests pass**, включая mock commit/push/recovery.
- Prisma generate/validate, ESLint max-warnings0, npm ls --all, npm audit
  --audit-level=critical, Android Expo export, Vite portal build: exit0.
- bash -n auto-codex.sh и git diff --check: exit0.
- Dependency inventory5 High/0 Critical; vendor findings не скрыты.

Команды: node node_modules/vitest/vitest.mjs run с JSON reporter; focused run
добавляет tests/integration/file-access-race.test.js и два task files выше.
Automation: python3 -B -m unittest discover -s scripts/automation -p 'test_*.py' -v.
Runner ENV/credentials не выводятся. JSON/logs содержат actual args/exit, schema
setup применяет только additive migrations без удаления прежних данных.
