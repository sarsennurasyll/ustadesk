import { it, expect, vi } from 'vitest';
import nodemailer from 'nodemailer';
import { notificationTemplate } from '../../services/api/src/modules/notifications/templates.js';
import { createDeliveryAdapters, whatsappLink } from '../../services/api/src/modules/notifications/adapters.js';
import { notificationWhatsAppSchema, organizationSettingsSchema } from '@ustadesk/shared';
it('renders all supported event templates in three languages without private data', () => {
 for (const kind of ['ASSIGNMENT', 'STATUS', 'APPROVAL', 'DEADLINE', 'LOW_STOCK']) {
  const messages = ['ru', 'kk', 'en'].map(locale => notificationTemplate(kind, locale));
  expect(new Set(messages.map(x => x.text)).size).toBe(3);
  expect(messages.every(x => x.subject.includes(x.text))).toBe(true);
 }
 expect(() => notificationTemplate('STATUS', 'xx')).toThrow('INVALID_NOTIFICATION_TEMPLATE');
});
it('rejects remote SMTP and never claims Expo success even with credentials', async () => {
 const adapters = createDeliveryAdapters({ SMTP_HOST: 'smtp.example.test', SMTP_PORT: '1025', EXPO_ACCESS_TOKEN: 'placeholder' });
 expect(await adapters.email('synthetic@example.test', notificationTemplate('STATUS'), 'synthetic')).toEqual({ state: 'UNCONFIGURED', errorCode: 'MAIL_UNCONFIGURED' });
 expect(await adapters.push()).toEqual({ state: 'UNCONFIGURED', errorCode: 'EXPO_UNCONFIGURED' });
 expect(await createDeliveryAdapters({ SMTP_HOST: '127.0.0.1', SMTP_PORT: '0' }).email()).toMatchObject({ state: 'UNCONFIGURED' });
});
it('constructs a WhatsApp link without sending and validates writable fields', () => {
 const url = new URL(whatsappLink('APPROVAL', 'kk', ('+7' + '0'.repeat(9) + '1')));
 expect(url.origin).toBe('https://wa.me');
 expect(url.pathname).toBe(('/7' + '0'.repeat(9) + '1'));
 expect(url.searchParams.get('text')).toBe(notificationTemplate('APPROVAL', 'kk').text);
 expect(() => whatsappLink('STATUS', 'ru', 'invalid')).toThrow('INVALID_PHONE');
 expect(notificationWhatsAppSchema.safeParse({ phone: ('+7' + '0'.repeat(9) + '1'), organizationId: 'foreign' }).success).toBe(false);
 expect(organizationSettingsSchema.safeParse({ locale: 'ru', timeZone: 'Asia/Almaty', notificationEmail: 'true' }).success).toBe(false);
});
it('sanitizes SMTP failures and closes the isolated transport', async () => {
 const close = vi.fn();
 const transport = vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
  sendMail: async () => { throw new Error('Synthetic private SMTP detail'); }, close,
 });
 try {
  const result = await createDeliveryAdapters({ SMTP_HOST: '127.0.0.1', SMTP_PORT: '1025' }).email('synthetic@example.test', notificationTemplate('STATUS'), 'synthetic');
  expect(result).toEqual({ state: 'RETRY', errorCode: 'MAIL_UNAVAILABLE' });
  expect(JSON.stringify(result)).not.toContain('private');
  expect(close).toHaveBeenCalledOnce();
 } finally { transport.mockRestore(); }
});
