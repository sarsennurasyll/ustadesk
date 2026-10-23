import { expect, it } from 'vitest';
import { approvalState, estimateFlow } from '../../apps/mobile/src/repairs/estimate-flow.js';
const now = Date.parse('2026-10-23T12:00:00Z');
const estimate = { id: 'estimate', version: 2, expiresAt: '2026-10-24T12:00:00Z' };
const approval = { estimateId: 'estimate', version: 2, expiresAt: estimate.expiresAt };
const order = { status: 'AWAITING_APPROVAL', availableTransitions: ['IN_REPAIR', 'DIAGNOSIS', 'DECLINED'].map(status => ({ status })) };
it('keeps decision receipts visible after expiry and marks only outstanding approvals expired', () => {
 expect(approvalState({ ...approval, expiresAt: '2020-01-01' }, estimate, now)).toBe('approvalExpired');
 expect(approvalState({ ...approval, decision: 'APPROVE', expiresAt: '2020-01-01' }, estimate, now)).toBe('APPROVE');
 expect(approvalState({ ...approval, revokedAt: '2026-10-23' }, estimate, now)).toBe('approvalRevoked');
});
it('never suggests repair on an old version decision or grants an unavailable transition', () => {
 expect(estimateFlow(order, {}, estimate, { ...approval, version: 1, decision: 'APPROVE' }, now).targets).not.toContain('IN_REPAIR');
 expect(estimateFlow({ ...order, availableTransitions: [] }, {}, estimate, { ...approval, decision: 'APPROVE' }, now).targets).toEqual([]);
});
it('requires findings and a live estimate for the guided send action', () => {
 const diagnosis = { status: 'DIAGNOSIS', availableTransitions: [{ status: 'AWAITING_APPROVAL' }] };
 expect(estimateFlow(diagnosis, null, estimate, null, now)).toEqual({ hint: 'flowFindings', targets: [] });
 expect(estimateFlow(diagnosis, {}, null, null, now)).toEqual({ hint: 'flowEstimate', targets: [] });
 expect(estimateFlow(diagnosis, {}, { ...estimate, expiresAt: '2020-01-01' }, null, now)).toEqual({ hint: 'flowExpired', targets: [] });
 expect(estimateFlow(diagnosis, {}, estimate, null, now).targets).toEqual(['AWAITING_APPROVAL']);
});
