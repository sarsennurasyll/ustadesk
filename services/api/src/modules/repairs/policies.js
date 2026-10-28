import { readOrganizationPolicies } from '../organizations/policies.js';
import { repairFinancialBalance } from '../payments/service.js';
import { AuthError } from '../auth/service.js';
export async function repairPolicyState(tx, order) {
 const organizationId = order.organizationId, repairOrderId = order.id;
 const policies = await readOrganizationPolicies(tx, organizationId);
 const estimate = await tx.estimate.findFirst({ where: { organizationId, repairOrderId }, orderBy: { version: 'desc' } });
 let approvalSource = null, customerDecisionBlocks = false;
 if (estimate) {
  const where = { organizationId, repairOrderId, estimateId: estimate.id, version: estimate.version };
  const customer = await tx.customerApproval.findFirst({ where: { ...where, decision: { not: null } }, orderBy: [{ decidedAt: 'desc' }, { decision: 'desc' }, { id: 'desc' }] });
  const negativeDecision = customer && customer.decision !== 'APPROVE';
  const verbal = customer?.decision === 'APPROVE' ? null : await tx.manualApproval.findFirst({ where: { ...where, ...(negativeDecision ? { customerDecisionId: customer.id } : {}) } });
  customerDecisionBlocks = Boolean(negativeDecision && !verbal);
  approvalSource = customer?.decision === 'APPROVE' ? 'CUSTOMER_LINK' : verbal ? 'STAFF_VERBAL' : null;
 }
 const financial = order.status === 'READY' ? await repairFinancialBalance(tx, organizationId, repairOrderId, order) : null;
 return { policies, approvalRequired: Boolean(estimate && (customerDecisionBlocks || policies.requireApproval.mode === 'always' || (policies.requireApproval.mode === 'aboveAmount' && BigInt(estimate.totalMinor.toString()) >= BigInt(policies.requireApproval.amountMinor)))), approved: Boolean(approvalSource), approvalSource, debtMinor: financial?.debtMinor ?? '0' };
}
export function transitionPolicyBlock(state, target, role) {
 if (['IN_REPAIR', 'AWAITING_PARTS'].includes(target) && state.approvalRequired && !state.approved) return 'APPROVAL_REQUIRED';
 if (target === 'DELIVERED' && BigInt(state.debtMinor) > 0n && (state.policies.deliveryWithDebt === 'forbid' || (state.policies.deliveryWithDebt === 'ownerOnly' && role !== 'OWNER'))) return 'DEBT_OUTSTANDING';
 return null;
}
export function transitionPolicyRequiresReason(state, target) {
 return target === 'DELIVERED' && BigInt(state.debtMinor) > 0n && ['ownerOnly', 'withReason'].includes(state.policies.deliveryWithDebt);
}
export function assertTransitionPolicy(state, input, role) {
 const blockedBy = transitionPolicyBlock(state, input.status, role);
 if (blockedBy) throw new AuthError(blockedBy === 'DEBT_OUTSTANDING' && state.policies.deliveryWithDebt === 'ownerOnly' ? 403 : 409, blockedBy === 'DEBT_OUTSTANDING' && state.policies.deliveryWithDebt === 'ownerOnly' ? 'FORBIDDEN' : blockedBy, 'Repair transition blocked by organization policy');
 if (transitionPolicyRequiresReason(state, input.status) && !input.reason?.trim()) throw new AuthError(400, 'REASON_REQUIRED', 'Debt exception reason required');
}
