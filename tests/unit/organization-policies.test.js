import { it, expect } from 'vitest';
import { organizationPoliciesSchema, organizationPoliciesPatchSchema, manualApprovalCreateSchema } from '@ustadesk/shared';
it('resolves isolated confirmed defaults and does not inject defaults into a PATCH', () => {
 const first = organizationPoliciesSchema.parse({});
 expect(first).toMatchObject({ requireApproval: { mode: 'always' }, deliveryWithDebt: 'ownerOnly', qualityCheckEnabled: true });
 first.requireApproval.mode = 'never';
 expect(organizationPoliciesSchema.parse({}).requireApproval.mode).toBe('always');
 expect(organizationPoliciesPatchSchema.parse({ qualityCheckEnabled: false })).toEqual({ qualityCheckEnabled: false });
});
it('accepts only exact bounded money and mode-specific settings', () => {
 expect(organizationPoliciesSchema.parse({ requireApproval: { mode: 'aboveAmount', amountMinor: Number.MAX_SAFE_INTEGER } }).requireApproval.amountMinor).toBe(Number.MAX_SAFE_INTEGER);
 for (const amountMinor of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, '100']) expect(organizationPoliciesPatchSchema.safeParse({ requireApproval: { mode: 'aboveAmount', amountMinor } }).success).toBe(false);
 for (const value of [{ requireApproval: { mode: 'always', amountMinor: 100 } }, { diagnosticFee: { mode: 'fixed' } }, { unknown: true }, { qualityCheckEnabled: 'false' }, { warrantyDaysDefault: -1 }]) expect(organizationPoliciesPatchSchema.safeParse(value).success).toBe(false);
});
it('requires a trimmed staff attestation with version and retry key, never a caller-chosen principal', () => {
 const id = '00000000-0000-4000-8000-000000000001', input = { repairOrderId: id, estimateId: id, version: 1, requestId: id, comment: ' Synthetic verbal attestation ' };
 expect(manualApprovalCreateSchema.parse(input).comment).toBe(input.comment.trim());
 expect(manualApprovalCreateSchema.parse({ ...input, customerDecisionId: id }).customerDecisionId).toBe(id);
 for (const invalid of [{ comment: '' }, { comment: ' ' }, { actorId: id }, { decision: 'APPROVE' }, { customerDecisionId: 'not-a-decision' }, { version: 0 }, { requestId: undefined }]) expect(manualApprovalCreateSchema.safeParse({ ...input, ...invalid }).success).toBe(false);
});
