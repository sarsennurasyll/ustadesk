import { Router } from 'express';
import { inventoryCreateSchema, inventoryListSchema, supplierCreateSchema, sessionListSchema, organizationIdSchema, stockMovementSchema, stockHistorySchema, idempotencyKeySchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createInventoryService } from './service.js';
import { createStockService } from '../stock-movements/service.js';
export function inventoryRoutes(prisma, secret) {
 const router = Router(), service = createInventoryService(prisma, secret), stock = createStockService(prisma, secret);
 const parse = (schema, value) => { const result = schema.safeParse(value); if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid inventory input'); return result.data; };
 router.post('/inventory', async (req, res) => res.status(201).json({ data: await service.create(req.headers.authorization, parse(inventoryCreateSchema, req.body)) }));
 router.get('/inventory', async (req, res) => res.json({ data: await service.list(req.headers.authorization, parse(inventoryListSchema, req.query)) }));
 router.get('/inventory/:id', async (req, res) => res.json({ data: await service.get(req.headers.authorization, parse(organizationIdSchema, req.params.id)) }));
 router.post('/suppliers', async (req, res) => res.status(201).json({ data: await service.supplierCreate(req.headers.authorization, parse(supplierCreateSchema, req.body)) }));
 router.get('/suppliers', async (req, res) => res.json({ data: await service.suppliers(req.headers.authorization, parse(sessionListSchema, req.query)) }));
 router.post('/stock-movements', async (req, res) => res.status(201).json({ data: await stock.create(req.headers.authorization, parse(stockMovementSchema, req.body), parse(idempotencyKeySchema, req.headers['idempotency-key'])) }));
 router.get('/stock-movements', async (req, res) => res.json({ data: await stock.list(req.headers.authorization, parse(stockHistorySchema, req.query)) }));
 return router;
}
