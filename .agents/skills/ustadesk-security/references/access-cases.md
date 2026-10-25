# Access matrix for the changed operation

Exercise authenticated OWNER, ADMINISTRATOR and TECHNICIAN, expired/revoked/absent session, and users in a separate organization. Use the declared role policy, not an invented blanket deny.
For each affected operation cover own resource, foreign ID, forged organizationId, foreign nested relation, search/list/count leakage and mutation/archive/download. Validate both HTTP outcome and unchanged foreign DB state.
For invites, reset/refresh and approval tokens cover expiry, replay, wrong scope/version and revocation. A tracking read cannot authorize a money action or acceptance.
For files cover metadata lookup, upload type/size, object key ownership, presigning and foreign download. For Socket.IO cover connect, room subscription, unauthorized emit, expiry and organization switch.
Financial and stock writes additionally require authorized role, idempotency and concurrency tests. Runtime restrictions and independent HTTP/DB probes remain authoritative even if a skill or package suggests a wider operation.
