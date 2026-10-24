# UstaDesk — Security Audit

Commit `227f16ade84cdce891e1d779a9868d8ffeb6f1f7`. Проверено локально 24.10.2026 на синтетических данных. Эксплуатация production, внешний pentest и полная гарантия безопасности не заявляются.

## Проверенные границы

| Область | Реальное доказательство | Результат/ограничение |
|---|---|---|
| Passwords | Register/login через HTTP и PostgreSQL; task-02-01/02-02 | Argon2id, memory 65536 KiB/time3/parallelism1; hash не выдаётся API |
| JWT | Independent alg=none, wrong audience, expired token; существующие auth suites | Все три запроса 401; алгоритм HS256, issuer/audience/type/sub/sid проверяются |
| Live identity | Auth читает session + current membership/user/org из БД | Revoked/expired/inactive отвергаются; pre-lock race отдельно POT-001 |
| Refresh | Реальная rotation → reuse старого refresh → проверка новой сессии | Rotation 200, replay 401, новая access-сессия после replay также 401 |
| RBAC/IDOR | Реальные Owner/Admin/Technician + две организации; nested read/write probes | Чужие repair/finance/diagnostic/estimate/reservation/attachment — 404; technician payment — 403 |
| DB tenant boundary | Composite FK, isolated migrations, отрицательные suites | Cross-tenant device/customer/repair связи отклоняются PostgreSQL |
| SQLi | HTTP search со строкой SQL attack + parameterized source review | Строка остаётся литералом, 200 с пустым результатом; interpolation raw SQL в этом пути нет |
| XSS | Реальный Chromium, сохранённые `<script>`/`<img onerror>` в синтетических строках | Данные показаны текстом, JS не исполнился; JSX SSR tests повторно прошли |
| REST headers | Все 88 registered method/path pairs с unauth/invalid inputs | no-store, nosniff, отсутствие CORS grants; API CSP/frame deny; unexpected 5xx не было |
| DB failure | Отдельный API с реальным недоступным PostgreSQL port1 | health 503, authenticated me 500 с безопасным INTERNAL_ERROR, без DSN/password |
| Brute force | Реальный DB fixed-window limiter в повторно выполненных auth/security suites | 10 login/email/15min и 300/IP/15min; malformed attempts учитываются; proxy headers не считаются IP |
| S3 ACL | Реальный private audit bucket, signed/unsigned GET, foreign API actor | Signed 200, unsigned 403, чужой actor 404; JPEG normalization/size/MIME/EXIF tests проходят |
| Tracking | Random 32-byte capability, hash-at-rest, expiry/revocation; HTTP + browser | Read-only allowlist, private notes не попали в portal; ссылка не означает согласие |
| Approval | Отдельный fragment/header token, explicit browser checkbox/POST, version/idempotency | GET не меняет решение; ровно один POST, reload не повторяет решение; это не юридическая подпись |
| Socket | Реальный handshake/session, попытка client join/write, stage-08/task-08-03 | Client message даёт FORBIDDEN; live membership и tenant boundary проверяются, hints не содержат order payload |
| Logs/secrets | Pino source/redaction behavioral tests; Gitleaks всей Git history | 36 commits, ~2.87 MB, 0 leaks, exit0; это не гарантирует отсутствие всех видов секретов |

Отдельные production secrets не выводились в отчёты. Runtime ENV и временные capability fixtures оставлены только в игнорируемой локальной папке. Продуктовые логи не содержат request bodies/URLs: ошибки пишутся кодами. Общая Pino redaction не заменяет дисциплину логирования новых полей.

## Подтверждённые проблемы

- **AUD-002, Medium:** при реальном SMTP outage forgot-password даёт known email 503 / unknown email 202. Это account enumeration oracle, а не захват аккаунта.
- **AUD-003, Medium:** короткий JWT secret не отклоняется startup config; health200/login500. Fail-closed auth сохраняется, но эксплуатационная готовность ложная.
- **AUD-001, Medium:** S3 delete до transaction оставляет active metadata без bytes при abort/revoked session. Это consistency defect; он не означает анонимный доступ к файлам.
- **AUD-011:** известные dependency findings требуют решения до реальных клиентов. Условия достижимости ниже; vendor High не равен доказанному High exploit UstaDesk.

Полные source lines, repro, expected/actual и validation — [ISSUES.md](ISSUES.md). Auth-before-lock в payments/intake и окончательная HTML/proxy policy остаются Potential Issues, не подтверждёнными exploit.

## Dependency audit: все 8 High + 3 Moderate

Свежий `npm audit --json` на исходном lockfile: **0 critical, 8 high, 3 moderate, 11 total**, exit1. Из 11 findings четыре являются исходными advisories, остальные наследуют риск через dependency chain. Таблица перечисляет каждый package finding, включая родителей.

| Package | Установлено | npm severity | Причина/цепочка | Достижимость и риск UstaDesk | Безопасный путь |
|---|---|---|---|---|---|
| node-forge | 1.4.0 | High | RSA PKCS#1 v1.5 verification, nested DigestAlgorithm | Нужна проверка атакующей подписи с low-exponent key; найден в Expo tooling/code-signing, не в Express HS256 JWT. Runtime exploit не воспроизведён | Patched version в advisory отсутствует; контролировать upstream, доверять только проверенным artifacts, не отключать signature verification |
| @expo/code-signing-certificates | 0.0.6 | High | Родитель node-forge | Tooling/certificate verification risk; не REST auth | Совместимое обновление upstream после проверки code-signing paths |
| @expo/cli | 55.0.37 | High | node-forge, code-signing-certificates, Zod3 | Dev/build tooling; не выставлять Metro/CLI в недоверенную сеть | Expo-supported upgrade; ограничение входов tooling; отдельный SDK/build/native regression |
| expo | 55.0.32 | High | Родитель @expo/cli | Audit aggregate, не отдельная доказанная mobile RCE | Не принимать предлагаемый npm downgrade54 как автоматически безопасный |
| zod | 3.25.76 в @expo/cli; root4.6.7 | High | Oversized collection validation memory exhaustion | Уязвим CLI copy; shared/API используют root4.6.7, выше patched4.6.6. Атака на API этим finding не доказана | Обновить CLI chain; не подменять Zod3 на4 без compatibility tests |
| deepmerge-ts | 7.1.5 | High | Recursive object graphs → stack exhaustion | В Prisma configuration tooling. Обычный JSON не создаёт self-reference; прямого HTTP path не найдено | Upstream compatible config update / проверенный upgrade до patched8; Prisma CLI regression |
| @prisma/config | 6.19.3 | High | Родитель deepmerge-ts | Config/build-time risk, не доказанный Prisma query injection | Совместимый Prisma/config upgrade |
| prisma | 6.19.3 | High | Родитель @prisma/config | CLI dependency; не отдельный exploit приложения | Не выполнять слепой переход на предложенный7.10.1; проверить Node, schema, client, migrations |
| decode-uri-component | 0.2.2 | Moderate | Malformed percent-decoding CPU DoS | query-string включает decoder. В исследованных Expo Router paths вызывается stringify; достижение уязвимого parse из UstaDesk не доказано | Patched0.5.0 через совместимую upstream chain либо отдельно доказанный override |
| query-string | 7.1.3 | Moderate | Родитель decoder | Наличие dependency подтверждено, runtime parsing exploit не заявляется | Обновление с совместимостью parse/stringify и deep links |
| expo-router | 55.0.18 | Moderate | Родитель query-string | Mobile navigation chain, вышеуказанный остаточный риск | Не ставить предложенный Router58 поверх SDK55 без supported migration |

Первичные advisory проверены 24.10.2026:

- [node-forge GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv): affected ≤1.4.0, patched version не указана; подделка RSA-подписи требует соответствующего verify path и ключа.
- [Zod GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5): affected <4.6.6, patched4.6.6; oversized collection validation может исчерпать память.
- [DeepmergeTS GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx): affected <8.0.0, patched8.0.0; нужны recursive object graphs, обычного JSON недостаточно.
- [decode-uri-component GHSA-vcc3-ghjq-m6fr](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr): affected ≤0.4.2, patched0.5.0; malformed encoded input может вызвать CPU DoS.

Reachability — вывод из lockfile и исследованных imports/callers, а не полное формальное доказательство. Exploit payloads против внешних сервисов не запускались. `npm audit fix`, overrides и обновления приложения не выполнялись.

## Ограничения и решение до пилота

Нужны закрытие/обоснованное документированное принятие dependency risks, исправление recovery oracle и startup validation, обработка S3/DB consistency, конечный TLS/proxy/secrets/backup runbook. No CORS grants — допустимый текущий same-origin дизайн, не найденный дефект. Реальные email, Expo push, WhatsApp и онлайн-платежи не отправлялись; Mailpit локальный. Дополнительная identity verification и юридическая электронная подпись не реализованы и не имитируются.
