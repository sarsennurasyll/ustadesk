import { Router } from 'express';
import { trackingCreateSchema, trackingRotateSchema, trackingTokenSchema, organizationIdSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { consumeAuthLimit } from '../auth/rate-limit.js';
import { createTrackingService } from './service.js';
export function trackingRoutes(prisma, secret, storage, portalOrigin) {
 const router = Router(), service = createTrackingService(prisma, secret, storage, portalOrigin);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid tracking input'); return result.data; };
 router.use(['/public/tracking', '/repairs/:id/tracking-links', '/repairs/:id/portal-files'], async (req, res, next) => {
  res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
  await consumeAuthLimit(prisma, 'tracking-ip', req.ip, 120, 60000);
  next();
 });
 router.post('/repairs/:id/tracking-links/rotate', async (req, res) => { parse(trackingRotateSchema, req.body); res.status(201).json({ data: await service.rotate(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }); });
 router.post('/repairs/:id/tracking-links', async (req, res) => res.status(201).json({ data: await service.issue(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(trackingCreateSchema, req.body)) }));
 router.delete('/repairs/:id/tracking-links/:token', async (req, res) => {
  await service.revoke(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(trackingTokenSchema, req.params.token));
  res.status(204).end();
 });
 router.get('/public/tracking/:token', async (req, res) => {
  if (!trackingTokenSchema.safeParse(req.params.token).success) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
  res.json({ data: await service.view(req.params.token) });
 });
 router.patch('/repairs/:id/portal-files/:kind/:fileId', async (req, res) => {
  if (!['photos', 'documents'].includes(req.params.kind) || typeof req.body?.visible !== 'boolean' || Object.keys(req.body).length !== 1) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid visibility');
  res.json({ data: await service.publish(req.headers.authorization, parse(organizationIdSchema, req.params.id), req.params.kind, parse(organizationIdSchema, req.params.fileId), req.body.visible) });
 });
 router.get('/public/tracking/:token/portal', async (req, res) => {
  if (!trackingTokenSchema.safeParse(req.params.token).success) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
  res.json({ data: await service.portal(req.params.token) });
 });
 router.get('/public/tracking/:token/portal/details', async (req, res) => {
  if (!trackingTokenSchema.safeParse(req.params.token).success) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
  res.json({ data: await service.portal(req.params.token, 'details') });
 });
 router.get('/public/tracking/:token/portal/:kind/:fileId', async (req, res) => {
  if (!trackingTokenSchema.safeParse(req.params.token).success || !['photos', 'documents'].includes(req.params.kind)) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
  const bytes = await service.portal(req.params.token, req.params.kind, parse(organizationIdSchema, req.params.fileId));
  res.set('X-Content-Type-Options', 'nosniff').set('Content-Disposition', req.params.kind === 'photos' ? 'inline; filename="repair.jpg"' : 'attachment; filename="repair.pdf"').type(req.params.kind === 'photos' ? 'image/jpeg' : 'application/pdf').send(bytes);
 });
 return router;
}
