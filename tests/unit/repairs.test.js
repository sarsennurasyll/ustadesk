import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { repairCreateSchema, repairListSchema } from '@ustadesk/shared';
import { canIntake, repairListOptions } from '../../apps/mobile/src/repairs/model.js';
it('validates intake fields and prohibits financial effects', () => {
 const input = { requestId: randomUUID(), customerId: randomUUID(), deviceId: randomUUID(), reportedIssue: '  Broken  ' };
 expect(repairCreateSchema.parse(input).reportedIssue).toBe('Broken');
 expect(repairCreateSchema.parse(input).priority).toBe('NORMAL');
 expect(repairCreateSchema.safeParse({ ...input, advance: 5 }).success).toBe(false);
 expect(repairCreateSchema.safeParse({ ...input, preliminaryPriceMinor: 2.5 }).success).toBe(false);
 expect(repairListSchema.safeParse({ pageSize: 101 }).success).toBe(false);
});
it('scopes mobile queries and hides intake for technicians', () => {
 expect(canIntake({ membership: { role: 'TECHNICIAN' } })).toBe(false);
 expect(canIntake({ membership: { role: 'OWNER' } })).toBe(true);
 expect(repairListOptions('a').queryKey).not.toEqual(repairListOptions('b').queryKey);
 expect(repairListOptions('a', 2).url).toContain('page=2');
});
