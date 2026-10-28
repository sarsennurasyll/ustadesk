import { Prisma } from '@prisma/client';
import { searchQueries } from '../../services/api/src/modules/search/queries.js';
// Explain the very same parameterized statement served by the HTTP endpoint.
export async function explainGlobalSearch(prisma, scope, q) {
 const queries = searchQueries({ ...scope, q, limit: 10 });
 const rows = await prisma.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${queries.repairs}`);
 return rows[0]['QUERY PLAN'][0];
}
