import { it, expect } from 'vitest';
import { financialTotals } from '../../services/api/src/modules/reports/service.js';
it('keeps exact aggregates above safe integer and does not net credits against debts', () => {
 const row = { status: 'DELIVERED', price: '9007199254740991', discounts: '0', payments: '1', refunds: '0', cost: '101' };
 expect(financialTotals([row, row])).toMatchObject({ revenueMinor: '18014398509481982', costMinor: '202', grossProfitMinor: '18014398509481780', debtMinor: '18014398509481980' });
 expect(financialTotals([{ ...row, status: 'CANCELLED', payments: '50' }, { ...row, status: 'ACCEPTED', price: '100', payments: '0' }])).toMatchObject({ revenueMinor: '0', debtMinor: '100', creditMinor: '50', costMinor: '101', workInProgressCostMinor: '101' });
});
