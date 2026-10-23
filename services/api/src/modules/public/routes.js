import { Router } from 'express';
import { trackingCreateSchema, trackingTokenSchema, organizationIdSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { consumeAuthLimit } from '../auth/rate-limit.js';
import { createTrackingService } from './service.js';
export function trackingRoutes(prisma, secret) {
 const router = Router(), service = createTrackingService(prisma, secret);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid tracking input'); return result.data; };
 router.use(['/public/tracking', '/repairs/:id/tracking-links'], async (req, res, next) => {
  res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
  await consumeAuthLimit(prisma, 'tracking-ip', req.ip, 120, 60000);
  next();
 });
 router.post('/repairs/:id/tracking-links', async (req, res) => res.status(201).json({ data: await service.issue(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(trackingCreateSchema, req.body)) }));
 router.delete('/repairs/:id/tracking-links/:token', async (req, res) => {
  await service.revoke(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(trackingTokenSchema, req.params.token));
  res.status(204).end();
 });
 router.get('/public/tracking/:token', async (req, res) => {
  if (!trackingTokenSchema.safeParse(req.params.token).success) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
  res.json({ data: await service.view(req.params.token) });
 });
 return router;
}
