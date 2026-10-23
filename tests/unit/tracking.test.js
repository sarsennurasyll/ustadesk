import { it, expect } from 'vitest';
import { trackingCreateSchema, trackingTokenSchema } from '@ustadesk/shared';
it('bounds tracking lifetime and rejects authority injection', () => {
 expect(trackingCreateSchema.parse({})).toEqual({ expiresInDays: 30 });
 for (const expiresInDays of [0, -1, 31, 1.5, '1']) expect(trackingCreateSchema.safeParse({ expiresInDays }).success).toBe(false);
 expect(trackingCreateSchema.safeParse({ scope: 'APPROVAL' }).success).toBe(false);
 expect(trackingTokenSchema.safeParse('a'.repeat(64)).success).toBe(true);
 expect(trackingTokenSchema.safeParse('UST-2026-000001').success).toBe(false);
});
