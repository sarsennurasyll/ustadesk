import { Router } from 'express';
import { paymentCreateSchema, refundCreateSchema, discountCreateSchema, paymentListSchema, idempotencyKeySchema, organizationIdSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createPaymentService } from './service.js';
export function paymentRoutes(prisma, secret) {
 const router = Router(), service = createPaymentService(prisma, secret);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid payment input'); return result.data; };
 for (const [path, kind, schema] of [['payments', 'PAYMENT', paymentCreateSchema], ['refunds', 'REFUND', refundCreateSchema], ['discounts', 'DISCOUNT', discountCreateSchema]]) {
  router.post('/' + path, async (req, res) => res.status(201).json({ data: await service.create(req.headers.authorization, kind, parse(schema, req.body), parse(idempotencyKeySchema, req.headers['idempotency-key'])) }));
  router.get('/' + path, async (req, res) => res.json({ data: await service.list(req.headers.authorization, kind, parse(paymentListSchema, req.query)) }));
 }
 router.get('/repairs/:id/finances', async (req, res) => res.json({ data: await service.summary(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }));
 return router;
}
