import { z } from 'zod';
// Shape validation only; server membership policies must authorize access.
export const organizationIdSchema = z.uuid();
export const memberRoleSchema = z.enum(['OWNER', 'ADMINISTRATOR', 'TECHNICIAN']);
export const localeSchema = z.enum(['ru', 'kk', 'en']);
// KZT minor units, without coercion or rounding.
export const moneyMinorSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const paginationSchema = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
}).strict();
