import { expect, it } from 'vitest';
import { registerSchema, loginSchema } from '@ustadesk/shared';
it('normalizes identity and rejects privilege assignment or unbounded passwords', () => {
 expect(loginSchema.parse({ email: ' OWNER@EXAMPLE.TEST ', password: 'placeholder-password' }).email).toBe('owner@example.test');
 expect(loginSchema.safeParse({ email: 'a@example.test', password: 'x'.repeat(129) }).success).toBe(false);
 expect(registerSchema.safeParse({ name: 'Owner', email: 'a@example.test', password: 'placeholder-password', organizationName: 'Workshop', role: 'OWNER' }).success).toBe(false);
});
