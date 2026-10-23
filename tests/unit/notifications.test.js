import { it, expect } from 'vitest';
import { retryDelay } from '../../services/api/src/modules/notifications/worker.js';
import { notificationQuerySchema } from '@ustadesk/shared';
it('uses bounded exponential backoff', () => {
 expect([1, 2, 3, 4, 5].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 16000]);
 expect(retryDelay(20)).toBe(60000);
});
it('bounds notification pagination and rejects client tenant overrides', () => {
 expect(notificationQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
 expect(notificationQuerySchema.safeParse({ organizationId: 'forged' }).success).toBe(false);
 expect(notificationQuerySchema.safeParse({ page: '-1' }).success).toBe(false);
});
