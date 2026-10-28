import { expect, it } from 'vitest';
import { estimateFlow } from '../../apps/mobile/src/repairs/estimate-flow.js';
import { transitionFormSchema } from '../../apps/mobile/src/repairs/model.js';
const now = Date.parse('2026-10-28T12:00:00Z'), estimate = { id: 'estimate', version: 1, expiresAt: '2026-10-29T12:00:00Z' };
const order = { status: 'AWAITING_APPROVAL', availableTransitions: [{ status: 'IN_REPAIR' }, { status: 'DIAGNOSIS', requiresReason: true }], approvalRequirement: { required: true, satisfied: true, source: 'STAFF_VERBAL' } };
it('uses the scoped server verbal receipt without claiming a customer-link decision', () => {
 expect(estimateFlow(order, {}, estimate, null, now)).toEqual({ hint: 'flowVerbalApproved', targets: ['IN_REPAIR'] });
});
it('keeps blocked or removed choices and missing required reasons off the transport boundary', () => {
 const schema = transitionFormSchema([{ status: 'IN_REPAIR', blockedBy: 'APPROVAL_REQUIRED' }, { status: 'DELIVERED', requiresReason: true }]);
 expect(schema.safeParse({ status: 'IN_REPAIR' }).success).toBe(false);
 expect(schema.safeParse({ status: 'READY' }).success).toBe(false);
 expect(schema.safeParse({ status: 'DELIVERED' }).success).toBe(false);
 expect(schema.safeParse({ status: 'DELIVERED', reason: 'Synthetic authorized exception' }).success).toBe(true);
});
it('permits policy-exempt work and still rejects every blocked server transition', () => {
 const exempt = { ...order, approvalRequirement: { required: false, satisfied: false, source: null } };
 expect(estimateFlow(exempt, {}, estimate, null, now)).toEqual({ hint: 'flowPolicyReady', targets: ['IN_REPAIR'] });
 const blocked = { ...order, availableTransitions: [{ status: 'IN_REPAIR', blockedBy: 'APPROVAL_REQUIRED' }], approvalRequirement: { required: true, satisfied: false, source: null } };
 expect(estimateFlow(blocked, {}, estimate, { estimateId: 'estimate', version: 1, decision: 'APPROVE' }, now).targets).toEqual([]);
});
