import { Router } from 'express';
import { customerCreateSchema, customerUpdateSchema, customerListSchema, organizationIdSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createCustomerService } from './service.js';
export function customerRoutes(prisma, secret) {
 const router = Router();
 const service = createCustomerService(prisma, secret);
 const parse = (schema, value) => {
  const result = schema.safeParse(value);
  if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid customer input');
  return result.data;
 };
 router.get('/customers', async (req, res) => res.json({ data: await service.list(req.headers.authorization, parse(customerListSchema, req.query)) }));
 router.post('/customers', async (req, res) => res.status(201).json({ data: await service.write(req.headers.authorization, null, parse(customerCreateSchema, req.body)) }));
 router.get('/customers/:id/history', async (req, res) => res.json({ data: await service.history(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }));
 router.get('/customers/:id', async (req, res) => res.json({ data: await service.get(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }));
 router.patch('/customers/:id', async (req, res) => res.json({ data: await service.write(req.headers.authorization, parse(organizationIdSchema, req.params.id), parse(customerUpdateSchema, req.body)) }));
 router.delete('/customers/:id', async (req, res) => res.json({ data: await service.write(req.headers.authorization, parse(organizationIdSchema, req.params.id), null, true) }));
 return router;
}
