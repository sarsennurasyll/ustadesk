import { repairCreateSchema } from '@ustadesk/shared';
export const canIntake = identity => ['OWNER', 'ADMINISTRATOR'].includes(identity?.membership?.role);
export const repairFormSchema = repairCreateSchema;
export function journalEntries(journal) {
 return [...(journal?.statusHistory ?? []).map(row => ({ ...row, entryType: 'status' })), ...(journal?.works ?? []).map(row => ({ ...row, entryType: 'work' }))]
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
export function repairListOptions(org, page = 1, search = '', filters = {}) {
 const params = Object.fromEntries(Object.entries({ ...filters, page, pageSize: 20, search }).filter(([, value]) => value !== undefined && value !== ''));
 return { staleTime: 15000, queryKey: ['repairs', org, params], url: '/api/v1/repairs/workspace?' + new URLSearchParams(params) };
}
