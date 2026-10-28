import { organizationPoliciesSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
export function resolveOrganizationPolicies(value) {
 const parsed = organizationPoliciesSchema.safeParse(value ?? {});
 if (!parsed.success) throw new AuthError(503, 'POLICY_UNAVAILABLE', 'Organization policy unavailable');
 return parsed.data;
}
export async function readOrganizationPolicies(tx, organizationId) {
 const settings = await tx.organizationSettings.findUnique({ where: { organizationId }, select: { policies: true } });
 return resolveOrganizationPolicies(settings?.policies);
}
