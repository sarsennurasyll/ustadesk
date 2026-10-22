import { z } from 'zod';
export const healthResponseSchema = z.object({ status: z.literal('ok'), database: z.literal('ok') }).strict();
export const foundationErrorCodeSchema = z.enum(['DATABASE_UNAVAILABLE', 'NOT_FOUND', 'INVALID_JSON', 'PAYLOAD_TOO_LARGE', 'INTERNAL_ERROR']);
export const apiErrorSchema = z.object({ error: z.object({ code: z.string().min(1), message: z.string().min(1) }).strict() }).strict();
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

export const loginSchema = z.object({
 email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
 password: z.string().min(12).max(128),
}).strict();
export const registerSchema = loginSchema.extend({
 name: z.string().trim().min(1).max(200),
 organizationName: z.string().trim().min(1).max(200),
});
