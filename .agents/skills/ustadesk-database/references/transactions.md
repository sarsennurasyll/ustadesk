# Transaction invariants

- Order numbers: database-backed tenant/year uniqueness; atomic allocation, never count()+1. Test simultaneous intake and rollback.
- Stock: nonnegative on-hand and reserved, available=on-hand-reserved. Reserve atomically with a condition/lock appropriate to the installed Prisma version. Two orders contesting the last unit produce one success, one conflict. Release/consume cannot repeat.
- Money: integer minor units or exact Decimal; one immutable ledger effect per organization-scoped idempotency key. Repeated identical payload returns the original result; a changed payload for that key conflicts. Refunds are separate linked entries with authorization and limits.
- Put state transition, ledger effect and required audit/outbox writes in one DB transaction. Test failure before commit, duplicate delivery after commit and concurrent independent requests.
- Treat serialization/deadlock retry separately from a business conflict. Retry only bounded known-safe work; an uncertain external side effect must not be repeated blindly.
