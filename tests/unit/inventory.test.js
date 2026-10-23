import { expect, it } from 'vitest';
import { inventoryCreateSchema, stockMovementSchema } from '@ustadesk/shared';
import { movementValue } from '../../services/api/src/modules/stock-movements/service.js';
it('values additions and proportional corrections exactly in integer tiyn', () => {
 expect(movementValue('0', 0, 1000000, 1000000000)).toBe(1000000000000000n);
 expect(movementValue('301', 3, -2, 0)).toBe(-200n);
 expect(movementValue('101', 1, -1, 0)).toBe(-101n);
});
it('rejects initial stock, zero receipts and decimal money instead of silently rounding', () => {
 expect(inventoryCreateSchema.safeParse({ name: 'Part', sku: 'synthetic', quantity: 1, purchasePriceMinor: 1, salePriceMinor: 2 }).success).toBe(false);
 expect(stockMovementSchema.safeParse({ inventoryItemId: '00000000-0000-4000-8000-000000000000', type: 'RECEIPT', quantity: 0, reason: 'Reason' }).success).toBe(false);
 expect(stockMovementSchema.safeParse({ inventoryItemId: '00000000-0000-4000-8000-000000000000', type: 'RECEIPT', quantity: 1, unitCostMinor: 1.5, reason: 'Reason' }).success).toBe(false);
});
