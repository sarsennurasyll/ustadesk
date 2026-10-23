import { Router } from 'express';
import { repairCreateSchema, repairListSchema, organizationIdSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createRepairService } from './service.js';
export function repairRoutes(prisma, secret) {
 const router = Router(), service = createRepairService(prisma, secret);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid repair input'); return result.data; };
 router.get('/repairs', async (req, res) => res.json({ data: await service.list(req.headers.authorization, parse(repairListSchema, req.query)) }));
 router.post('/repairs', async (req, res) => res.status(201).json({ data: await service.intake(req.headers.authorization, parse(repairCreateSchema, req.body)) }));
 router.get('/repairs/:id', async (req, res) => res.json({ data: await service.get(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }));
 return router;
}
