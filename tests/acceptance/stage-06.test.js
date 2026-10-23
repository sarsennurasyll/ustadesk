// Re-run the original real HTTP/PostgreSQL scenarios as the cumulative stage
// contract: concurrency, rollback, rounding, tenant/RBAC, immutable payments,
// refunds, reservations, and the reporting reconciliation introduced here.
import '../tasks/task-06-01.test.js';
import '../tasks/task-06-02.test.js';
import '../tasks/task-06-03.test.js';
import '../tasks/task-06-04.test.js';
