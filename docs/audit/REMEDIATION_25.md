# UstaDesk — свежие права публикации и доступ клиентского портала

25.10.2026, baseline2043c881ce0d1809e43188319737ed0a80fe26dd. Scope:
tracking issue/revoke, file visibility, portal summary/details/file release и
basic tracking expiry. Без изменения API schemas, TTL, limiter или consent.

## Подтверждённые причины

Staff issue/revoke/visibility проверяли admin до transaction. Token/file write
или AuditLog INSERT мог ждать Repair FK lock, пока logout/deactivation/downgrade
уже committed. Затем операция завершалась с cached grant. Реальные проверки
фиксируют status и persisted token/visibility/audit counts одной assertion.
Snapshot default не решал проблему: stale grant оставался и там. Конкурентный
проигравший revoke возвращал204 даже после logout во время ожидания Token row.

Public file proxy проверял capability/visibility до S3 GET. После отзыва/expiry/
scope change, opt-out либо logical photo revoke во время GET всё ещё возвращал
200 с binary payload. Portal summary/details также не проверяли capability после
последних SQL reads, возвращая JSON после revocation/expiry. Read-only здесь не
означало безопасную выдачу по отозванной capability.

Первый полный baseline **42 cases:30 fail,12 pass**,0 pending. Из failures16
staff writes меняли состояние после потери прав (включая4 snapshot cases),1
конкурентный revoke receipt не требовал свежей сессии,9 выдавали private bytes
после инвалидации,4 — portal JSON после отзыва/expiry. Receipt и read failures не
выдаются за создание новых rows. Позитивные/foreign pool1 controls уже проходили.

Дополнительный review после начального fix добавил3 integrity cases: valid
corrupted PDF правильно давал503, но revoked/hidden request тоже получал503
вместо общего404 (2 fail/1 pass в selective run). Ошибка SHA проверялась раньше
final ACL. Ещё один selective test показал basic tracking200, если фактический
expiresAt истёк за время lookup: bound new Date проверял только начало SELECT.
Эти4 cases добавлены к исходным42, а не приписаны первому baseline. Selective
runs не исполняли остальные cases и не являются обязательными full gates.

## Исправление

Общий private locked helper открывает ReadCommitted, проверяет live admin через
transaction client, захватывает tenant-scoped Repair FOR UPDATE и повторяет
pinned membership/tenant check до lookup, receipt, mutation или audit. Такой
порядок не требует второго соединения. Foreign tenant404, technician403,
logout/inactive401; issue остаётся новым random token на каждый POST, revoke
повторяется204 с одним audit, visibility сохраняет свой existing repeat policy.
Новые явные row locks упорядочены так же, как соседние repair/file writers.

Capability helper связывает исходный token ID/hash/scope с тем же order/tenant и
live expiry/revoke. После S3 GET один fresh query дополнительно фильтрует relation
файла: тот же ID/tenant/order, customerVisible=true и non-revoked photo. Это одна
SQL admission, а не два независимых permission/visibility reads с новым gap.
Только затем проверяется PDF SHA-256: unauthorized/private404, valid corrupted
PDF503 DOCUMENT_UNAVAILABLE, целостность не отключена. Bytes возвращаются после
этой проверки; транзакция не охватывает сеть. Public storage URL не выдаётся.

Summary/details повторяют capability check после сборки ответа. Helper и basic
tracking view сравнивают returned expiresAt с текущими часами после DB await;
служебное expiresAt не добавляется в public projection. Нет новых wire fields/
codes, миграций, pool/timeouts/global DB settings, автоматического delivery или
consent. Это final admission, не отмена response после более позднего revoke.
Решение ADR-060; OpenAPI семи операций и owning docs обновлены.

## Регрессии и реальная инфраструктура

`tests/integration/tracking-access-race.test.js` —46 cases:

- Staff25:4 authorized pool1/repeat policies,4 foreign pool1,12 queued session/
  role invalidations,4 snapshot downgrades,1 losing revoke receipt after logout.
- Public21:9 invalidations during real S3 GET,2 authorized delayed downloads,
 4 delayed JSON capability invalidations,2 cross-order file bindings,3 integrity
  precedence cases и1 actual time expiry during lookup.

Две отдельные additive test schemas удерживают обычный IP limiter120/min, без
сброса таблиц, fake forwarded IP или bypass. Fixtures только example.test,
настоящие login и HTTP. PostgreSQL clients имеют независимые pool/session names;
pg_stat_activity/pg_blocking_pids подтверждают exact waits. Owner mutations и
Prisma barriers исполняют реальные SQL, recorder rethrows ошибки и должен быть
пустым после fix. Состояние token/file/audit проверяется в DB, не строками кода.

Loopback proxy пересылает настоящий signed S3 method/path/headers/body без
изменения подписи, задерживая выбранный2xx response. Проверены JPEG decode и
%PDF bytes у разрешённых ответов; denied assertion включает privatePayload=false.
Тест целостности портит только собственный synthetic fixture object. TTL case
использует реальный clock/expiry и bounded delay до истечения, без fake timers
или изменения server TTL policy. Заголовки no-store/no-referrer сохранены; GET
не пишет consent/download audit и не подтверждает доставку. Secrets/capabilities
не выводятся и raw evidence остаётся ignored.

Raw evidence: `.codex-progress/tmp/tracking-access-20261025-8qw8pgkh/`. Public
summary: `evidence/tracking-access-race.json`. Исходные2034 runner records и
PROGRESS diff/transaction journals/attestation сохраняются; доверенный publisher
использует отдельный audit journal, content/history/Gitleaks и exact remote SHA.

## Ограничения

Ранее полученные bytes/допущенный response нельзя отозвать поздним revoke;
не гарантируется отмена передачи после admission. Это self-review конкретных
путей, не доказательство отсутствия всех races. Vendor High, прежние PostgreSQL
SIGSEGV/supervisor EPERM остаются открытыми. Нет новых native/device/production
проверок, внешних уведомлений или запуска runner development. Protected runner,
Skills, manifests, schema/migrations и прежние tests не меняются.

## Неповторившийся сбой полного прогона

Первый full run: **742 pass/1 fail/0 pending**, exit1. Все46 новых portal cases
прошли; прежний scan-delivery.test.js ожидал2 EMAIL DELIVERED до последнего tenant,
увидел1. Сохранённая isolated schema содержит2 inbox DELIVERED,1 EMAIL DELIVERED и
1 EMAIL PENDING/attempts0/history[]; это не доказанный SMTP failure/retry. Future
RETRY остался1. Read-only inspection не меняет данные, failed JSON/log не заменены.

Восемь bounded наблюдаемых worker runs с реальными DB/Mailpit дали по2 inbox/
2 EMAIL,0 logger errors. SQL trace показывает, что Prisma явно передаёт timestamp
в INSERT availableAt; конкретная причина initial missed claim не установлена.
Clock/precision/load — возможные направления, а не доказанный диагноз. Отдельный
неизменённый scan-delivery suite:4/4 pass,0 pending. Production worker и его
tests/assertions/лимиты не менялись, сбой не объявляется исправленным.

Контрольный full run использует прежние workers/timeouts/test include без filters.
Original failed report, delivery-inspection.json, scan-observations.json и targeted
recheck остаются в raw evidence; наличие green recheck не закрывает этот риск.

## Финальные gates

- Контрольный full Vitest: **743/743 pass**,0 failed/pending, exit0, без изменения
  кода между прогонами. Initial742/1 failed остаётся отдельным failed report.
- Current focused: **60/60 pass**, все46 новых cases и task07-01/07-03/07-04.
- Automation **208/208 pass**, mock commit/push/recovery сохранены.
- Prisma generate/validate, ESLint, npm ls --all, critical audit gate, Android
  Expo export и Vite portal build: exit0. npm audit5 High/0 Critical остаётся.
- bash -n auto-codex.sh и git diff --check проверяются перед publication.

Команды: node node_modules/vitest/vitest.mjs run с JSON reporter; current focused
передаёт tracking-access-race.test.js и три task suites выше. Automation:
python3 -B -m unittest discover -s scripts/automation -p 'test_*.py' -v.
Actual args/exit/JSON/logs в raw evidence, ENV values не выводятся.
