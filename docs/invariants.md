# UstaDesk — обязательные инварианты

Ниже требования к будущим backend/DB модулям. Сейчас shared проверяет только форму
входа; проверки tenant, RBAC и транзакций появятся вместе с реальными API/DB.

| Владелец | Правило |
|---|---|
| Identity policy | Tenant выводится из активного membership аутентифицированного пользователя. organizationId из body/header/path не доказывает доступ. Каждый read/write/list и вложенный FK scoped tenant. |
| API policies | OWNER управляет компанией, сотрудниками, всеми заказами, складом, аналитикой и аудитом. ADMINISTRATOR принимает устройства, ведёт клиентов/заказы, документы, платежи и выдачу. TECHNICIAN видит назначенные заказы и меняет диагностику, работы, фото и разрешённые статусы; нет административного/финансового доступа. Default deny; конкретные действия проверяются на сервере. |
| Public policy | CUSTOMER не staff role и не требует аккаунта; только случайная ограниченная отзывная capability. Tracking не даёт approval. Публичная выдача через allowlist, без внутренних заметок и чужих контактов. |
| Prisma + owning service | Tenant FK/unique constraints дополняют policies. История immutable, архивирование вместо удаления. Изменение статуса, history, audit и outbox — одна транзакция. |
| Payments | KZT: 10000 = 100.00 ₸. API использует целые безопасные minor units, DB — точное Decimal/целое. Без float расчётов и неявного округления. Totals считает сервер с проверкой переполнения. Возврат отдельной записью, не правкой платежа. Kaspi — только ручной способ. |
| Inventory | available = quantity - reserved >= 0. Резерв/списание выполняются атомарно с блокировкой либо условным update, ledger и audit в той же транзакции. Две заявки на последнюю деталь дают один успех. |
| Inventory/payments | Idempotency scoped tenant+operation+key; одинаковый payload возвращает сохранённый результат, другой fingerprint — conflict; запись результата атомарна с операцией. |
| Estimates | Approval — явное действие для неизменной версии, expiry/revoke проверяются сервером; просмотр ссылки не согласие. |
| Socket/notifications | Socket room только по подтверждённому membership с проверкой expiry/revoke; REST — источник восстановления. Доставка через outbox после commit, внешние адаптеры честно unconfigured. |
| Security | Не хранить пароли разблокировки устройств; auth secrets/tokens не логировать. Private files — случайные object keys и серверный ACL. |

UI скрывает недоступные действия, но не заменяет policy. Тесты будущих модулей
проверяют IDOR на двух tenant, rollback, concurrency и повторные запросы на PostgreSQL.

CX-11 (ADR-069, IN_PROGRESS): Organization policies gate actual transitions under
Organization→Repair / ReadCommitted, with live post-lock scope. Current estimate
requires public APPROVE or a distinct ManualApproval, by always/aboveAmount; latest
negative client decision requires explicit new verbal acknowledgment of that decision
(PD-011), never an old replay. Delivery debt is exact persisted ledger balance;
ownerOnly requires OWNER+reason, withReason a reason, forbid denies. Policy changes
and transitions serialize on Organization. Preview is RepeatableRead and not authority.
