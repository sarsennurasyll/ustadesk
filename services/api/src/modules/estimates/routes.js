import { Router } from 'express';
import { estimateCreateSchema, organizationIdSchema, sessionListSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createEstimateService } from './service.js';
export function estimateRoutes(prisma, secret) {
 const router = Router(), service = createEstimateService(prisma, secret);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid estimate input'); return result.data; };
 router.post('/estimates', async (req, res) => res.status(201).json({ data: await service.create(req.headers.authorization, parse(estimateCreateSchema, req.body)) }));
 router.get('/repairs/:id/estimates', async (req, res) => res.json({ data: await service.history(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(sessionListSchema, req.query)) }));
 return router;
}
