import { expect, it } from 'vitest';
import { customerApprovalMessage, whatsAppMessageUrl } from '../../apps/mobile/src/ui/sharing.js';
const url = 'https://portal.example.test/approval/00000000-0000-4000-8000-000000000001#' + 'a'.repeat(64);
it('builds localized approval messages without private device or customer details or consent claims', () => {
 const input = { organizationName: 'Synthetic Workshop', orderNumber: 'UST-2026-000142', device: { manufacturer: 'Synthetic', model: 'Phone', serialNumber: 'PRIVATE-SERIAL', notes: 'PRIVATE-NOTE' }, internalNotes: 'PRIVATE-INTERNAL', url };
 for (const locale of ['ru', 'kk', 'en']) {
  const text = customerApprovalMessage({ ...input, locale });
  expect(text).toContain(input.organizationName); expect(text).toContain(input.orderNumber);
  expect(text).toContain('Synthetic Phone'); expect(text).toContain(url); expect(text).not.toContain('PRIVATE-');
 }
 expect(customerApprovalMessage({ ...input, locale: 'ru' })).toContain('не означает согласия');
 expect(customerApprovalMessage({ ...input, locale: 'kk' })).toContain('келісім болып саналмайды');
 expect(customerApprovalMessage({ ...input, locale: 'en' })).toContain('is not consent');
});
it('preserves the separate fragment capability in WhatsApp text without making it a query on the portal', () => {
 const message = customerApprovalMessage({ locale: 'ru', organizationName: 'Synthetic', orderNumber: 'UST-2026-000142', url });
 const target = new URL(whatsAppMessageUrl('+1 (202) 555-0199', message));
 expect(target.pathname).toBe('/12025550199'); expect(target.searchParams.get('text')).toBe(message);
 const link = new URL(url); expect(link.search).toBe(''); expect(link.hash).toBe('#' + 'a'.repeat(64));
});
