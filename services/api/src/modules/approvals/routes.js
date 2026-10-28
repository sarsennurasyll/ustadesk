import { Router } from 'express';
import { approvalCreateSchema, approvalDecisionSchema, approvalTokenSchema, organizationIdSchema, sessionListSchema, manualApprovalCreateSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { consumeAuthLimit } from '../auth/rate-limit.js';
import { createApprovalService } from './service.js';
export function approvalRoutes(prisma, secret, portalOrigin) {
 const router = Router(), service = createApprovalService(prisma, secret, portalOrigin);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid approval input'); return result.data; };
 router.post('/approvals/manual', async (req, res) => res.status(201).json({ data: await service.recordManual(req.headers.authorization, parse(manualApprovalCreateSchema, req.body)) }));
 router.get('/repairs/:id/manual-approvals', async (req, res) => res.json({ data: await service.manualHistory(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(sessionListSchema, req.query)) }));
 router.post('/approvals', async (req, res) => res.status(201).set('Cache-Control', 'no-store').json({ data: await service.issue(req.headers.authorization, parse(approvalCreateSchema, req.body)) }));
 router.get('/repairs/:id/approvals', async (req, res) => res.json({ data: await service.history(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(sessionListSchema, req.query)) }));
 router.post('/approvals/:id/revoke', async (req, res) => res.json({ data: await service.revoke(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }));
 router.use('/public/approvals', async (req, res, next) => { res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer'); await consumeAuthLimit(prisma, 'approval-ip', req.ip, 120, 60000); next(); });
 router.get('/public/approvals/:id', async (req, res) => res.json({ data: await service.view(parse(organizationIdSchema, req.params.id), parse(approvalTokenSchema, req.headers['x-approval-token'])) }));
 router.post('/public/approvals/:id/decision', async (req, res) => res.json({ data: await service.decide(parse(organizationIdSchema, req.params.id), parse(approvalTokenSchema, req.headers['x-approval-token']), parse(approvalDecisionSchema, req.body)) }));
 return router;
}
