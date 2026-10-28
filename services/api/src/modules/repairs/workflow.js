import { AuthError } from '../auth/service.js';
export const forwardTransitions = {
 ACCEPTED: ['DIAGNOSIS', 'CANCELLED'],
 DIAGNOSIS: ['AWAITING_APPROVAL', 'CANCELLED', 'DECLINED'],
 AWAITING_APPROVAL: ['AWAITING_PARTS', 'IN_REPAIR', 'CANCELLED', 'DECLINED'],
 AWAITING_PARTS: ['IN_REPAIR', 'CANCELLED', 'DECLINED'],
 IN_REPAIR: ['QUALITY_CHECK', 'CANCELLED', 'DECLINED'],
 QUALITY_CHECK: ['READY'], READY: ['DELIVERED'],
 DELIVERED: [], CANCELLED: [], DECLINED: [],
};
const returns = { DIAGNOSIS: ['ACCEPTED'], AWAITING_APPROVAL: ['DIAGNOSIS'], AWAITING_PARTS: ['AWAITING_APPROVAL'], IN_REPAIR: ['AWAITING_PARTS', 'AWAITING_APPROVAL'], QUALITY_CHECK: ['IN_REPAIR'], READY: ['QUALITY_CHECK'] };
export function allowedTransitions(from, policies) {
 const targets = forwardTransitions[from] ?? [];
 return from === 'IN_REPAIR' && policies?.qualityCheckEnabled === false ? [...targets, 'READY'] : targets;
}
export function validateTransition(from, input, role, policies) {
 if (input.expectedStatus && input.expectedStatus !== from) throw new AuthError(409, 'STATUS_CONFLICT', 'Repair status changed');
 const rollback = returns[from]?.includes(input.status);
 if (!allowedTransitions(from, policies).includes(input.status) && !rollback) throw new AuthError(409, 'INVALID_TRANSITION', 'Transition not permitted');
 if (role === 'TECHNICIAN' && (rollback || ['ACCEPTED', 'READY', 'DELIVERED', 'CANCELLED', 'DECLINED'].includes(input.status))) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
 if (rollback && !input.reason?.trim()) throw new AuthError(400, 'REASON_REQUIRED', 'Return reason required');
 return Boolean(rollback);
}
