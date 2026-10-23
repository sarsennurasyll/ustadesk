import { it, expect } from 'vitest';
import { approvalCreateSchema, approvalDecisionSchema, approvalTokenSchema } from '@ustadesk/shared';
const id = '7b3aedbe-38a3-420b-8f99-f30a72a13865';
it('requires an explicit confirmed decision, immutable version and retry key', () => {
 const input = { version: 1, requestId: id, decision: 'APPROVE', confirmed: true, comment: ' Yes ' };
 expect(approvalDecisionSchema.parse(input).comment).toBe('Yes');
 for (const invalid of [{ confirmed: false }, { confirmed: undefined }, { version: 0 }, { decision: 'VIEW' }, { requestId: undefined }, { organizationId: id }]) expect(approvalDecisionSchema.safeParse({ ...input, ...invalid }).success).toBe(false);
 expect(approvalCreateSchema.parse({ repairOrderId: id, estimateId: id, version: 1, requestId: id }).requiresIdentityVerification).toBe(false);
 expect(approvalTokenSchema.safeParse('tracking-capability').success).toBe(false);
 expect(approvalTokenSchema.safeParse('a'.repeat(64)).success).toBe(true);
});
