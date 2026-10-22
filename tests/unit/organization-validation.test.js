import { describe, expect, it } from 'vitest';
import { invitationSchema, memberUpdateSchema, organizationSettingsSchema, invitationAcceptSchema } from '@ustadesk/shared';
describe('organization write contracts', () => {
 it('normalizes invite recipient and rejects privilege escalation and tenant injection', () => {
  expect(invitationSchema.parse({ email: ' Synthetic@Example.Test ', role: 'TECHNICIAN' }).email).toBe('synthetic@example.test');
  expect(invitationSchema.safeParse({ email: 'synthetic@example.test', role: 'OWNER' }).success).toBe(false);
  expect(memberUpdateSchema.safeParse({ organizationId: 'foreign', active: true }).success).toBe(false);
  expect(memberUpdateSchema.safeParse({}).success).toBe(false);
 });
 it('validates settings, recipient credentials and token boundaries', () => {
  expect(organizationSettingsSchema.safeParse({ locale: 'kk', timeZone: 'Asia/Almaty' }).success).toBe(true);
  expect(organizationSettingsSchema.safeParse({ locale: 'unknown', timeZone: 'Asia/Almaty' }).success).toBe(false);
  expect(invitationAcceptSchema.safeParse({ token: 'a'.repeat(64), password: 'short' }).success).toBe(false);
  expect(invitationAcceptSchema.safeParse({ token: 'a'.repeat(64), role: 'OWNER' }).success).toBe(false);
 });
});
