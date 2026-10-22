# UstaDesk — стабильные API-договорённости

Реализован GET /health; остальные бизнес-контракты пока планируются.
Источник обязательных endpoint/body/status contracts: IMPLEMENTATION_PLAN.md,
разделы «Обязательные инженерные контракты» и «Контракты независимого HTTP probe».
Проверяющий код: scripts/automation/probe.py. Не менять его под реализацию.

- REST base: /api/v1; health: /health с реальной проверкой PostgreSQL.
- Ответы: data либо error с code/message; список — data.items с pagination.
- Роли OWNER/ADMINISTRATOR/TECHNICIAN; tenant принадлежит подтверждённому membership.
- Деньги KZT в целых минимальных единицах; 10000 = 100.00 ₸.
- Idempotency-Key и conflict semantics обязательны для stock/payment операций по плану.
- Public tracking — allowlist полей, отдельная capability от явного approval challenge.
- docs/openapi.json описывает GET /health: 200 {status:"ok",database:"ok"}, 503 error DATABASE_UNAVAILABLE.
- Неизвестный маршрут: 404 NOT_FOUND; malformed JSON: 400 INVALID_JSON; payload >1 MiB: 413 PAYLOAD_TOO_LARGE.
- Health — публичная проверка без tenant данных; Organization CRUD наружу не открыт.

Перед изменением контракта найти его потребителей: mobile API client/screens,
customer portal, shared Zod schemas, task/stage suites и independent probe. Если
изменение противоречит защищённому контракту, остановиться с конкретным blocker,
не менять verifier. Не дублировать всю таблицу endpoints в этом индексе; добавлять
только новые принятые договорённости и ссылки на затронутые OpenAPI paths/решения.
