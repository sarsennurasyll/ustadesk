import { customerCreateSchema, deviceCreateSchema } from '@ustadesk/shared';
import { z } from 'zod';
export const canUseCRM = identity => ['OWNER', 'ADMINISTRATOR'].includes(identity?.membership?.role);
const nullable = schema => z.preprocess(value => value === '' ? null : value, schema);
export const customerFormSchema = customerCreateSchema.extend({ email: nullable(customerCreateSchema.shape.email), notes: nullable(customerCreateSchema.shape.notes) });
export const deviceFormSchema = deviceCreateSchema.extend({ serialNumber: nullable(deviceCreateSchema.shape.serialNumber) });
export function crmListOptions(org, resource, { search = '', page = 1, archived = 'false', customerId } = {}) {
 const params = { search: search.trim(), page, pageSize: 20, archived, ...(customerId ? { customerId } : {}) };
 return { queryKey: ['crm', org, resource, params], url: `/api/v1/${resource}?${new URLSearchParams(params)}` };
}
export async function saveCRM(request, resource, id, data) {
 return (await request({ method: id ? 'patch' : 'post', url: `/api/v1/${resource}${id ? '/' + id : ''}`, data })).data.data;
}
export const hasDuplicatePhone = result => result?.warnings?.some(warning => warning.code === 'DUPLICATE_PHONE') === true;

export function crmCardOptions(org, resource, id) {
 return { queryKey: ['crm', org, resource, 'card', id], url: `/api/v1/${resource}/${id}/history` };
}
