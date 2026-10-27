import express, { Router } from 'express';
import { attachmentUploadSchema, organizationIdSchema, sessionListSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createAttachmentService } from './service.js';
export function attachmentRoutes(prisma, secret, storage) {
 const router = Router(), service = createAttachmentService(prisma, secret, storage);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid attachment input'); return result.data; };
 const root = '/repairs/:repairId/attachments';
 router.use(root, async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  parse(organizationIdSchema, req.params.repairId);
  await service.scope(req.headers.authorization, req.params.repairId);
  next();
 });
 router.post(root, express.raw({ type: () => true, limit: '8mb' }), async (req, res) => {
  const { requestId } = parse(attachmentUploadSchema, req.query);
  res.status(201).json({ data: await service.upload(req.headers.authorization, req.params.repairId, requestId, req.body, req.headers['content-type']) });
 });
 router.get(root, async (req, res) => res.json({ data: await service.list(req.headers.authorization, req.params.repairId, parse(sessionListSchema, req.query)) }));
 router.get(root + '/:id/download', async (req, res) => res.json({ data: await service.download(req.headers.authorization, req.params.repairId, parse(organizationIdSchema, req.params.id)) }));
 router.delete(root + '/:id', async (req, res) => res.json({ data: await service.revoke(req.headers.authorization, req.params.repairId, parse(organizationIdSchema, req.params.id)) }));
 return router;
}
