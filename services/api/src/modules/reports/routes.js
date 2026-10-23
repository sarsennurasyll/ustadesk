import { Router } from 'express';
import { financialReportQuerySchema, reconciliationQuerySchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createReportService } from './service.js';
export function reportRoutes(prisma, secret) {
 const router = Router(), service = createReportService(prisma, secret);
 for (const [path, method, schema] of [['financial', 'financial', financialReportQuerySchema], ['stock-reconciliation', 'reconciliation', reconciliationQuerySchema]]) {
  router.get('/reports/' + path, async (req, res) => {
   const result = schema.safeParse(req.query);
   if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid report query');
   res.set('Cache-Control', 'no-store').json({ data: await service[method](req.headers.authorization, result.data) });
  });
 }
 return router;
}
