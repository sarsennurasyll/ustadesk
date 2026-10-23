import { it, expect } from 'vitest';
import { reservationCreateSchema, reservationActionSchema } from '@ustadesk/shared';
import { stockView } from '../../services/api/src/modules/inventory/service.js';
it('projects available stock separately from physical and reserved quantities', () => {
 expect(stockView({ quantity: 7, reservedQuantity: 5 })).toEqual({ quantity: 7, reservedQuantity: 5, availableQuantity: 2 });
 expect(stockView({ quantity: 1, reservedQuantity: 1 }).availableQuantity).toBe(0);
});
it('validates reservation quantities, required finalization reasons and writable fields', () => {
 const body = { repairOrderId: '00000000-0000-4000-8000-000000000000', quantity: 1 };
 expect(reservationCreateSchema.parse(body).reason).toBe('Repair parts reservation');
 for (const quantity of [0, -1, 1.5, 1000001]) expect(reservationCreateSchema.safeParse({ ...body, quantity }).success).toBe(false);
 expect(reservationCreateSchema.safeParse({ ...body, organizationId: body.repairOrderId }).success).toBe(false);
 expect(reservationActionSchema.safeParse({ reason: ' ' }).success).toBe(false);
 expect(reservationActionSchema.parse({ reason: ' Installed ' })).toEqual({ reason: 'Installed' });
});
