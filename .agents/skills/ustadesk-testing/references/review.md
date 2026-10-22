# Scoped review and regression

Use git status and a relevant diff; include untracked source files. Fix the target revision/working patch for the review. Read unchanged callers only when needed to explain changed behavior.
Check server policy, tenant-scoped relation lookups, money precision, transaction boundaries, idempotency and file/socket capabilities for the affected path. Review migrations as new immutable history, and check API consumers plus public response allowlists.
For a finding record the trigger, observable defect, exact file/line and a test that fails before the fix. Resolve confirmed in-scope findings; separate remaining blockers from manual-device or external-delivery limitations. Do not inflate style preferences into defects.
A concurrency test uses separate operations/connections, not a mocked array of promises. A rollback test checks DB state after failure. A portal approval test checks that GET/view causes no approval write.
For CI changes inspect permissions, pull-request trust, artifact contents and secret exposure. Existing workflows must not gain deployment, publishing, token printing, unpinned install scripts or access to production.
