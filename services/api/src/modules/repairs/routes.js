import { Router } from 'express';
import { repairWorkspaceSchema, repairAssignmentSchema, repairDashboardSchema, repairCreateSchema, repairListSchema, organizationIdSchema, repairTransitionSchema, repairWorkSchema, repairJournalSchema, sessionListSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createRepairService } from './service.js';
export function repairRoutes(prisma, secret, portalOrigin) {
 const router = Router(), service = createRepairService(prisma, secret, portalOrigin);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid repair input'); return result.data; };
 router.post('/repairs/:id/transitions', async (req, res) => res.json({ data: await service.transition(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(repairTransitionSchema, req.body)) }));
 router.post('/repairs/:id/works', async (req, res) => res.status(201).json({ data: await service.addWork(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(repairWorkSchema, req.body)) }));
 router.get('/repairs/:id/journal', async (req, res) => res.json({ data: await service.journal(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(repairJournalSchema, req.query)) }));
 router.get('/repairs/:id/audit', async (req, res) => res.json({ data: await service.audit(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(sessionListSchema, req.query)) }));
 router.get('/repairs/workspace', async (req, res) => res.json({ data: await service.workspace(req.headers.authorization, parse(repairWorkspaceSchema, req.query)) }));
 router.get('/repairs/dashboard', async (req, res) => res.json({ data: await service.dashboard(req.headers.authorization, parse(repairDashboardSchema, req.query)) }));
 router.patch('/repairs/:id/assignment', async (req, res) => res.json({ data: await service.assign(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(repairAssignmentSchema, req.body)) }));
 router.get('/repairs', async (req, res) => res.json({ data: await service.list(req.headers.authorization, parse(repairListSchema, req.query)) }));
 router.post('/repairs', async (req, res) => res.status(201).json({ data: await service.intake(req.headers.authorization, parse(repairCreateSchema, req.body)) }));
 router.get('/repairs/:id', async (req, res) => res.json({ data: await service.get(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }));
 return router;
}
