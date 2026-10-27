import { Router } from 'express';
import { documentCreateSchema, organizationIdSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createDocumentService } from './service.js';
export function documentRoutes(prisma, secret, storage) {
 const router = Router(), service = createDocumentService(prisma, secret, storage);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid document input'); return result.data; };
 router.use('/documents', (req, res, next) => { res.set('Cache-Control', 'private, no-store').set('Referrer-Policy', 'no-referrer').set('X-Content-Type-Options', 'nosniff'); next(); });
 router.post('/documents', async (req, res) => res.status(201).json({ data: await service.create(req.headers.authorization, parse(documentCreateSchema, req.body)) }));
 router.get('/documents/:id', async (req, res) => res.json({ data: await service.locate(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }));
 router.get('/documents/:id/download', async (req, res) => {
  const bytes = await service.download(req.headers.authorization, parse(organizationIdSchema, req.params.id));
  res.type('application/pdf').set('Content-Disposition', `attachment; filename="document-${req.params.id}.pdf"`).send(bytes);
 });
 return router;
}
