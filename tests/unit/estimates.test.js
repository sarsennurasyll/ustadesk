import { it, expect } from 'vitest';
import { estimateCreateSchema } from '@ustadesk/shared';
it('validates exact integer money, trims text and caps aggregate overflow', () => {
 const input = { repairOrderId: '7b3aedbe-38a3-420b-8f99-f30a72a13865', expiresAt: '2030-01-01T00:00:00Z', items: [{ type: 'LABOR', description: ' Work ', quantity: 2, unitPriceMinor: 101 }] };
 expect(estimateCreateSchema.parse(input).items[0].description).toBe('Work');
 expect(estimateCreateSchema.parse(input).risk).toBe('');
 expect(estimateCreateSchema.safeParse({ ...input, items: [{ ...input.items[0], quantity: 0 }] }).success).toBe(false);
 expect(estimateCreateSchema.safeParse({ ...input, items: [{ ...input.items[0], unitPriceMinor: 0.1 }] }).success).toBe(false);
 expect(estimateCreateSchema.safeParse({ ...input, items: Array.from({ length: 100 }, () => ({ ...input.items[0], quantity: 100000, unitPriceMinor: 1000000000 })) }).success).toBe(false);
});
