import { Router } from 'express';
import { notificationQuerySchema, notificationIdSchema, notificationWhatsAppSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createNotificationService } from './service.js';
export function notificationRoutes(prisma, secret) {
 const router = Router(), service = createNotificationService(prisma, secret);
 router.post('/notifications/:id/whatsapp', async (req, res) => {
  const id = notificationIdSchema.safeParse(req.params.id), input = notificationWhatsAppSchema.safeParse(req.body);
  if (!id.success || !input.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid WhatsApp link input');
  res.set('Cache-Control', 'no-store').json({ data: await service.whatsapp(req.headers.authorization, id.data, input.data) });
 });
 router.get('/notifications', async (req, res) => {
  const parsed = notificationQuerySchema.safeParse(req.query);
  if (!parsed.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid notification query');
  res.set('Cache-Control', 'no-store').json({ data: await service.list(req.headers.authorization, parsed.data) });
 });
 router.get('/notifications/:id', async (req, res) => {
  const parsed = notificationIdSchema.safeParse(req.params.id);
  if (!parsed.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid notification id');
  res.set('Cache-Control', 'no-store').json({ data: await service.get(req.headers.authorization, parsed.data) });
 });
 return router;
}
