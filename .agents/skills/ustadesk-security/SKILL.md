---
name: ustadesk-security
description: "Review or implement UstaDesk authentication, role policy, tenant isolation, public links, file ACL and socket authorization. Use on trust boundaries or an explicitly scoped security review."
---

Identify attacker-controlled identifiers, the authenticated principal, active membership and the protected operation. Trace the check into data access, storage or socket subscription; UI hiding and a decoded JWT alone are not authorization.
Use [access cases](references/access-cases.md) when altering auth, tenant policies, public tokens or money/stock permissions. Cover two organizations and multiple roles, with both owner and foreign resource IDs. Report a finding with a reachable trigger, affected path and reproducible test; avoid speculative severity labels.
Sessions require refresh rotation/reuse detection and explicit revocation. Public tracking and approval are separate scoped capabilities; merely viewing a link is never approval. Presigned file access and socket room membership must inherit tenant policy and expiry/revocation behavior.
Whitelist public response fields; check error messages, logs, nested relations, attachments and notifications for leaks. Keep actual keys/PII out of fixtures and memory. Reuse the protected scanner and existing gates. Do not install external scan services, send source elsewhere, weaken guards or replace tests with a security checklist.
