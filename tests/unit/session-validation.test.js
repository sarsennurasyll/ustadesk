import { describe, expect, it } from 'vitest';
import { refreshSchema, recoverySchema, resetPasswordSchema, sessionListSchema } from '@ustadesk/shared';
import { createRecoveryMailer } from '../../services/api/src/modules/auth/mail.js';
describe('session wire validation and mail boundary', () => {
 it('normalizes recovery email and rejects extra fields and malformed tokens', () => {
  expect(recoverySchema.parse({ email: ' SYNTHETIC@EXAMPLE.TEST ' }).email).toBe('synthetic@example.test');
  expect(recoverySchema.safeParse({ email: 'a@example.test', role: 'OWNER' }).success).toBe(false);
  expect(refreshSchema.safeParse({ refreshToken: 'short' }).success).toBe(false);
  expect(resetPasswordSchema.safeParse({ token: 'a'.repeat(64), password: 'short' }).success).toBe(false);
  expect(sessionListSchema.parse({})).toEqual({ page: 1, pageSize: 20 });
  expect(sessionListSchema.safeParse({ pageSize: '101' }).success).toBe(false);
 });
 it('refuses unconfigured or external SMTP without attempting delivery', async () => {
  for (const env of [{}, { SMTP_HOST: 'smtp.example.test', SMTP_PORT: '25' }, { SMTP_HOST: '127.0.0.1', SMTP_PORT: 'invalid' }]) {
   const mailer = createRecoveryMailer(env);
   expect(mailer.configured).toBe(false);
   await expect(mailer.sendReset('synthetic@example.test', 'placeholder')).rejects.toMatchObject({ status: 503, code: 'MAIL_UNCONFIGURED' });
  }
 });
});
