import { repairCreateSchema } from '@ustadesk/shared';
export const canIntake = identity => ['OWNER', 'ADMINISTRATOR'].includes(identity?.membership?.role);
export const repairFormSchema = repairCreateSchema;
export function repairListOptions(org, page = 1, search = '') {
 const params = { page, pageSize: 20, search };
 return { queryKey: ['repairs', org, params], url: '/api/v1/repairs?' + new URLSearchParams(params) };
}
