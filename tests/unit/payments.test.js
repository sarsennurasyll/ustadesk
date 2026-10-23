import { it, expect } from 'vitest';
import { paymentCreateSchema, refundCreateSchema } from '@ustadesk/shared';
import { financialBalance } from '../../services/api/src/modules/payments/service.js';
const id = '12345678-1234-4234-8234-123456789012';
it('calculates integer debt, discount and refund without rounding', () => {
 expect(financialBalance('10001', '1000', '8000', '101')).toMatchObject({ totalMinor: '9001', netPaidMinor: '7899', debtMinor: '1102', creditMinor: '0' });
 expect(financialBalance('0', '0', '9007199254740992', '1').creditMinor).toBe('9007199254740991');
 expect(financialBalance('101', '1', '200', '0')).toMatchObject({ debtMinor: '0', creditMinor: '100' });
});
it('accepts only explicit manual integer payments and reasoned refunds', () => {
 for (const method of ['CASH', 'BANK_TRANSFER', 'KASPI_MANUAL', 'OTHER']) expect(paymentCreateSchema.safeParse({ repairOrderId: id, amountMinor: 1, method }).success).toBe(true);
 for (const amountMinor of [0, -1, 0.1, Number.MAX_SAFE_INTEGER + 1]) expect(paymentCreateSchema.safeParse({ repairOrderId: id, amountMinor, method: 'CASH' }).success).toBe(false);
 expect(paymentCreateSchema.safeParse({ repairOrderId: id, amountMinor: 100, method: 'CARD' }).success).toBe(false);
 expect(refundCreateSchema.safeParse({ paymentId: id, amountMinor: 1, reason: '' }).success).toBe(false);
});
