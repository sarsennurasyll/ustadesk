import { createAuthService } from '../auth/service.js';
import { searchQueries } from './queries.js';
export function createSearchService(prisma, secret) {
 return {
  async search(header, input) {
   return prisma.$transaction(async tx => {
    const identity = await createAuthService(tx, secret).authenticate(header);
    const technician = identity.membership.role === 'TECHNICIAN';
    const queries = searchQueries({ ...input, organizationId: identity.organization.id,
     assignedMemberId: technician ? identity.membership.id : undefined });
    const repairs = await tx.$queryRaw(queries.repairs);
    // CRM remains admin-only, as in the existing customer/device services.
    const customers = technician ? [] : await tx.$queryRaw(queries.customers);
    const devices = technician ? [] : await tx.$queryRaw(queries.devices);
    return { repairs, customers, devices };
   }, { isolationLevel: 'RepeatableRead' });
  },
 };
}
