import { Router } from 'express';
import { diagnosticCreateSchema, organizationIdSchema, sessionListSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createDiagnosticService } from './service.js';
export function diagnosticRoutes(prisma, secret) {
 const router = Router(), service = createDiagnosticService(prisma, secret);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid diagnostic input'); return result.data; };
 router.post('/diagnostics', async (req, res) => res.status(201).json({ data: await service.create(req.headers.authorization, parse(diagnosticCreateSchema, req.body)) }));
 router.get('/repairs/:id/diagnostics', async (req, res) => res.json({ data: await service.history(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(sessionListSchema, req.query)) }));
 return router;
}
