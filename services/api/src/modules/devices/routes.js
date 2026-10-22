import { Router } from 'express';
import { deviceCreateSchema, deviceUpdateSchema, deviceListSchema, organizationIdSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createDeviceService } from './service.js';
export function deviceRoutes(prisma, secret) {
 const router = Router();
 const service = createDeviceService(prisma, secret);
 const parse = (schema, value) => {
  const result = schema.safeParse(value);
  if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid device input');
  return result.data;
 };
 router.get('/devices', async (req, res) => res.json({ data: await service.list(req.headers.authorization, parse(deviceListSchema, req.query)) }));
 router.post('/devices', async (req, res) => res.status(201).json({ data: await service.write(req.headers.authorization, null, parse(deviceCreateSchema, req.body)) }));
 router.get('/devices/:id/history', async (req, res) => res.json({ data: await service.history(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }));
 router.get('/devices/:id', async (req, res) => res.json({ data: await service.get(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }));
 router.patch('/devices/:id', async (req, res) => res.json({ data: await service.write(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(deviceUpdateSchema, req.body)) }));
 router.delete('/devices/:id', async (req, res) => res.json({ data: await service.write(req.headers.authorization, parse(organizationIdSchema, req.params.id), null, true) }));
 return router;
}
