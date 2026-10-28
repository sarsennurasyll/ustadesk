import { z } from 'zod';
import { detectQueryType } from './search.js';
import { normalizePhone } from './phone.js';
export { detectQueryType } from './search.js';
export { normalizePhone } from './phone.js';
export const globalSearchSchema = z.object({
 q: z.string().trim().min(1).max(200).refine(q => detectQueryType(q).type !== 'invalid'),
 limit: z.coerce.number().int().min(1).max(10).default(10),
}).strict();

export const documentCreateSchema = z.object({
 repairOrderId: z.uuid(),
 type: z.enum(['INTAKE', 'DIAGNOSTIC', 'ESTIMATE', 'WORK_COMPLETION', 'DELIVERY', 'WARRANTY']),
 locale: z.enum(['ru', 'kk', 'en']).default('ru'),
 requestId: z.uuid().optional(),
}).strict();
export const estimateItemSchema = z.object({ type: z.enum(['LABOR', 'PART']), description: z.string().trim().min(1).max(500), quantity: z.number().int().min(1).max(100000), unitPriceMinor: z.number().int().min(0).max(1000000000) }).strict();
export const estimateCreateSchema = z.object({ repairOrderId: z.uuid(), items: z.array(estimateItemSchema).min(1).max(100), risk: z.string().trim().max(4000).default(''), expiresAt: z.iso.datetime({ offset: true }), requestId: z.uuid().optional() }).strict().refine(value => value.items.reduce((sum, row) => sum + BigInt(row.quantity) * BigInt(row.unitPriceMinor), 0n) <= BigInt(Number.MAX_SAFE_INTEGER), { message: 'Total exceeds safe integer range', path: ['items'] });
export const diagnosticOutcomeSchema = z.enum(['REPAIRABLE', 'NOT_WORTH_REPAIRING', 'NEEDS_MORE_TESTS', 'CUSTOMER_DECLINED']);
export const diagnosticCreateSchema = z.object({ repairOrderId: z.uuid(), findings: z.string().trim().min(1).max(4000), outcome: diagnosticOutcomeSchema, requestId: z.uuid().optional() }).strict();
export const attachmentUploadSchema = z.object({ requestId: z.uuid() }).strict();
export const deviceCreateSchema = z.object({
 customerId: z.uuid(),
 type: z.string().trim().min(1).max(100),
 manufacturer: z.string().trim().min(1).max(200),
 model: z.string().trim().min(1).max(200),
 serialNumber: z.string().trim().min(1).max(200).nullable().optional(),
}).strict();
export const healthResponseSchema = z.object({ status: z.literal('ok'), database: z.literal('ok') }).strict();
export const foundationErrorCodeSchema = z.enum(['DATABASE_UNAVAILABLE', 'NOT_FOUND', 'INVALID_JSON', 'PAYLOAD_TOO_LARGE', 'INTERNAL_ERROR']);
export const apiErrorSchema = z.object({ error: z.object({ code: z.string().min(1), message: z.string().min(1) }).strict() }).strict();
// Shape validation only; server membership policies must authorize access.
export const organizationIdSchema = z.uuid();
export const memberRoleSchema = z.enum(['OWNER', 'ADMINISTRATOR', 'TECHNICIAN']);
export const localeSchema = z.enum(['ru', 'kk', 'en']);
// KZT minor units, without coercion or rounding.
export const moneyMinorSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const organizationPolicyFields = {
 requireApproval: z.discriminatedUnion('mode', [z.object({ mode: z.literal('always') }).strict(), z.object({ mode: z.literal('never') }).strict(), z.object({ mode: z.literal('aboveAmount'), amountMinor: moneyMinorSchema }).strict()]),
 deliveryWithDebt: z.enum(['forbid', 'ownerOnly', 'withReason', 'allow']),
 diagnosticFee: z.discriminatedUnion('mode', [z.object({ mode: z.literal('free') }).strict(), z.object({ mode: z.literal('fixed'), amountMinor: moneyMinorSchema.positive() }).strict(), z.object({ mode: z.literal('freeIfApproved'), amountMinor: moneyMinorSchema.positive() }).strict()]),
 warrantyDaysDefault: z.number().int().min(0).max(3650),
 storageDays: z.number().int().min(1).max(3650),
 qualityCheckEnabled: z.boolean(), technicianCanEstimate: z.boolean(), inventoryEnabled: z.boolean(),
};
export const organizationPoliciesPatchSchema = z.object(organizationPolicyFields).partial().strict();
export const organizationPoliciesSchema = z.object({
 requireApproval: organizationPolicyFields.requireApproval.default(() => ({ mode: 'always' })),
 deliveryWithDebt: organizationPolicyFields.deliveryWithDebt.default('ownerOnly'),
 diagnosticFee: organizationPolicyFields.diagnosticFee.default(() => ({ mode: 'free' })),
 warrantyDaysDefault: organizationPolicyFields.warrantyDaysDefault.default(30),
 storageDays: organizationPolicyFields.storageDays.default(30),
 qualityCheckEnabled: organizationPolicyFields.qualityCheckEnabled.default(true),
 technicianCanEstimate: organizationPolicyFields.technicianCanEstimate.default(true),
 inventoryEnabled: organizationPolicyFields.inventoryEnabled.default(true),
}).strict();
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

export const refreshSchema = z.object({ refreshToken: z.string().regex(/^[A-Za-z0-9_-]{64}$/) }).strict();
export const recoverySchema = loginSchema.pick({ email: true });
export const resetPasswordSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{64}$/), password: loginSchema.shape.password }).strict();
export const sessionIdSchema = z.uuid();
export const sessionListSchema = z.object({
 page: z.coerce.number().int().min(1).max(100000).default(1),
 pageSize: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

export const organizationSettingsSchema = z.object({
 policies: organizationPoliciesPatchSchema.optional(),
 trackingExpiresInDays: z.number().int().min(1).max(30).optional(),
 notificationEmail: z.boolean().optional(),
 notificationPush: z.boolean().optional(),
 requisites: z.string().trim().max(2000).nullable().optional(),
 publicContact: z.string().trim().max(500).nullable().optional(),
 locale: localeSchema,
 timeZone: z.enum(['Asia/Almaty', 'Asia/Aqtau', 'Asia/Aqtobe', 'Asia/Atyrau', 'Asia/Oral', 'Asia/Qostanay', 'Asia/Qyzylorda']),
}).strict();
export const invitationSchema = z.object({ email: loginSchema.shape.email, role: z.enum(['ADMINISTRATOR', 'TECHNICIAN']) }).strict();
export const invitationAcceptSchema = z.object({
 token: resetPasswordSchema.shape.token,
 name: registerSchema.shape.name.optional(),
 password: loginSchema.shape.password.optional(),
}).strict();
export const memberUpdateSchema = z.object({ role: z.enum(['ADMINISTRATOR', 'TECHNICIAN']).optional(), active: z.boolean().optional() }).strict().refine(value => Object.keys(value).length > 0);
export const switchOrganizationSchema = z.object({ organizationId: organizationIdSchema }).strict();

export const customerPhoneSchema = z.string().trim().max(40).regex(/^[+\d\s().-]+$/).transform(normalizePhone).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
export const customerCreateSchema = z.object({
 name: z.string().trim().min(1).max(200),
 phone: customerPhoneSchema,
 email: z.email().max(254).transform(value => value.toLowerCase()).nullable().optional(),
 notes: z.string().trim().max(4000).nullable().optional(),
}).strict();
export const customerUpdateSchema = customerCreateSchema.partial().refine(value => Object.keys(value).length > 0);
export const customerListSchema = sessionListSchema.extend({
 search: z.string().trim().max(200).default(''),
 sortBy: z.enum(['name', 'createdAt', 'updatedAt']).default('name'),
 sortOrder: z.enum(['asc', 'desc']).default('asc'),
 archived: z.enum(['false', 'true', 'all']).default('false'),
}).strict();

export const deviceUpdateSchema = deviceCreateSchema.partial().refine(value => Object.keys(value).length > 0);
export const deviceListSchema = customerListSchema.extend({
 customerId: organizationIdSchema.optional(),
 sortBy: z.enum(['model', 'createdAt', 'updatedAt']).default('model'),
}).strict();

export const repairCreateSchema = z.object({
 requestId: z.uuid().optional(), customerId: z.uuid(), deviceId: z.uuid(),
 reportedIssue: z.string().trim().min(1).max(4000),
 priority: z.enum(['LOW', 'NORMAL', 'URGENT']).default('NORMAL'),
 assignedMemberId: z.uuid().nullable().default(null),
 accessories: z.string().trim().max(2000).default(''),
 condition: z.string().trim().max(2000).default(''),
 expectedAt: z.iso.datetime({ offset: true }).nullable().default(null),
 preliminaryPriceMinor: moneyMinorSchema.nullable().default(null),
}).strict();
export const repairListSchema = sessionListSchema.extend({ search: z.string().trim().max(200).default('') }).strict();

export const repairStatusSchema = z.enum(['ACCEPTED', 'DIAGNOSIS', 'AWAITING_APPROVAL', 'AWAITING_PARTS', 'IN_REPAIR', 'QUALITY_CHECK', 'READY', 'DELIVERED', 'CANCELLED', 'DECLINED']);
export const repairTransitionSchema = z.object({
 status: repairStatusSchema, expectedStatus: repairStatusSchema.optional(),
 comment: z.string().trim().max(4000).default(''),
 reason: z.string().trim().min(1).max(2000).optional(),
}).strict();
export const repairWorkSchema = z.object({
 description: z.string().trim().min(1).max(4000),
 visibility: z.enum(['PRIVATE', 'PUBLIC']).default('PRIVATE'),
 kind: z.enum(['WORK', 'NOTE']).default('WORK'),
}).strict();
export const repairJournalSchema = sessionListSchema.extend({ visibility: z.enum(['ALL', 'PUBLIC']).default('ALL') }).strict();

export const repairWorkspaceSchema = repairListSchema.extend({
 status: repairStatusSchema.optional(), priority: z.enum(['LOW', 'NORMAL', 'URGENT']).optional(),
 assignedMemberId: z.union([z.uuid(), z.literal('unassigned')]).optional(),
 overdue: z.enum(['true', 'false']).optional(),
}).strict();
export const repairAssignmentSchema = z.object({ assignedMemberId: z.uuid().nullable() }).strict();
export const repairDashboardSchema = z.object({ days: z.coerce.number().int().refine(n => n === 7 || n === 30).default(7) }).strict();

export const approvalCreateSchema = z.object({ repairOrderId: z.uuid(), estimateId: z.uuid(), version: z.number().int().positive(), requestId: z.uuid(), requiresIdentityVerification: z.boolean().default(false) }).strict();
export const manualApprovalCreateSchema = z.object({ repairOrderId: z.uuid(), estimateId: z.uuid(), version: z.number().int().positive(), requestId: z.uuid(), customerDecisionId: z.uuid().optional(), comment: z.string().trim().min(1).max(2000) }).strict();
export const approvalDecisionSchema = z.object({ version: z.number().int().positive(), requestId: z.uuid(), decision: z.enum(['APPROVE', 'REJECT', 'CLARIFICATION']), comment: z.string().trim().max(2000).default(''), confirmed: z.literal(true) }).strict();
export const approvalTokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const trackingRotateSchema = z.object({}).strict();
export const trackingCreateSchema = z.object({ expiresInDays: z.number().int().min(1).max(30).default(30) }).strict();
export const trackingTokenSchema = z.string().regex(/^[a-f0-9]{64}$/);

export const inventoryCreateSchema = z.object({
 name: z.string().trim().min(1).max(200), sku: z.string().trim().min(1).max(100),
 category: z.string().trim().max(200).default(''), manufacturer: z.string().trim().max(200).default(''), location: z.string().trim().max(200).default(''),
 supplierId: z.uuid().nullable().default(null), quantity: z.literal(0).default(0),
 purchasePriceMinor: moneyMinorSchema.max(1000000000), salePriceMinor: moneyMinorSchema.max(1000000000), minimumQuantity: z.number().int().min(0).max(1000000).default(0),
}).strict();
export const supplierCreateSchema = z.object({ name: z.string().trim().min(1).max(200) }).strict();
export const inventoryListSchema = sessionListSchema.extend({ search: z.string().trim().max(200).default(''), lowStock: z.enum(['true', 'false']).optional() });
export const stockMovementSchema = z.object({
 inventoryItemId: z.uuid(), type: z.enum(['RECEIPT', 'ADJUSTMENT']), quantity: z.number().int().min(-1000000).max(1000000).refine(value => value !== 0),
 reason: z.string().trim().min(1).max(1000), unitCostMinor: moneyMinorSchema.max(1000000000).optional(),
}).strict().refine(value => value.type !== 'RECEIPT' || value.quantity > 0, { path: ['quantity'], message: 'Receipt must be positive' }).refine(value => value.quantity > 0 || value.unitCostMinor === undefined, { path: ['unitCostMinor'], message: 'Negative adjustments use stored valuation' });
export const stockHistorySchema = sessionListSchema.extend({ inventoryItemId: z.uuid() });
export const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

export const reservationCreateSchema = z.object({ repairOrderId: z.uuid(), quantity: z.number().int().min(1).max(1000000), reason: z.string().trim().min(1).max(1000).default('Repair parts reservation') }).strict();
export const reservationActionSchema = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();

export const paymentMethodSchema = z.enum(['CASH', 'BANK_TRANSFER', 'KASPI_MANUAL', 'OTHER']);
export const paymentCreateSchema = z.object({ repairOrderId: z.uuid(), amountMinor: moneyMinorSchema.positive(), method: paymentMethodSchema, reason: z.string().trim().min(1).max(1000).default('Manual payment') }).strict();
export const refundCreateSchema = z.object({ paymentId: z.uuid(), amountMinor: moneyMinorSchema.positive(), reason: z.string().trim().min(1).max(1000) }).strict();
export const discountCreateSchema = z.object({ repairOrderId: z.uuid(), amountMinor: moneyMinorSchema.positive(), reason: z.string().trim().min(1).max(1000) }).strict();
export const paymentListSchema = sessionListSchema.extend({ repairOrderId: z.uuid() }).strict();
export const financialReportQuerySchema = z.object({}).strict();
export const reconciliationQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) }).strict();

export const notificationQuerySchema = z.object({
 page: z.coerce.number().int().min(1).max(100000).default(1),
 pageSize: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
export const notificationIdSchema = z.uuid();
export const notificationWhatsAppSchema = z.object({ phone: z.string().regex(/^\+[1-9]\d{7,14}$/), locale: localeSchema.default('ru') }).strict();
