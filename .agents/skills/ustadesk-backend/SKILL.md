---
name: ustadesk-backend
description: "Implement or debug UstaDesk JavaScript Express modules, REST contracts, background workers and local adapters. Use for server behavior and API design; migration design belongs to ustadesk-database."
---

Resolve route contracts from docs/api-contract.md and only the affected OpenAPI paths. Keep routes/controllers thin, put domain operations in the existing owning service, and keep authorization policy explicit at the boundary and data access.
Validate body, query and path values with shared Zod schemas; whitelist writable fields. Return the fixed data/error envelope, bounded pagination and stable status/error codes. Await promises and forward asynchronous failures to the common handler; do not swallow failures or log request credentials.
Derive organization scope from the authenticated membership, including related resource lookups. A client organizationId is never authorization. Trace read and mutation paths separately, including archive and download endpoints.
Keep a transaction around the domain invariant and write its audit/outbox record in the same transaction when required. Put external side effects outside the transaction and behind the existing local/unconfigured adapters. Explain actual retry/idempotency behavior to callers.
Before returning, test the normal path, malformed input, foreign organization and retry/conflict path with real API and PostgreSQL where relevant. Reuse installed libraries and the common error/logging setup; JavaScript/JSX only.
