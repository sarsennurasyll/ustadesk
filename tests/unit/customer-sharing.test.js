import { expect, it, vi } from 'vitest';
import { createShareActions, customerTrackingMessage, publicShareUrl, whatsAppMessageUrl } from '../../apps/mobile/src/ui/sharing.js';
const url = 'https://portal.example.test/tracking/' + 'a'.repeat(64);
const input = { organizationName: 'Synthetic Workshop', orderNumber: 'UST-2026-000142', device: { manufacturer: 'Synthetic', model: 'Phone', serialNumber: 'PRIVATE-SERIAL', notes: 'PRIVATE-NOTE' }, url, internalNotes: 'PRIVATE-INTERNAL' };
it('builds three localized messages from an explicit safe field allowlist only', () => {
 for (const locale of ['ru', 'kk', 'en']) {
  const text = customerTrackingMessage({ ...input, locale });
  expect(text).toContain('Synthetic Workshop'); expect(text).toContain(input.orderNumber);
  expect(text).toContain('Synthetic Phone'); expect(text).toContain(url);
  expect(text).not.toContain('PRIVATE-');
 }
 expect(customerTrackingMessage({ ...input, locale: 'kk' })).toContain('Жөндеу күйі');
});
it('normalizes the recipient and percent-encodes text without altering the actual customer link', () => {
 const text = customerTrackingMessage({ ...input, locale: 'ru' });
 const target = new URL(whatsAppMessageUrl('+1 (202) 555-0199', text));
 expect(target.origin).toBe('https://wa.me'); expect(target.pathname).toBe('/12025550199');
 expect(target.searchParams.get('text')).toBe(text);
 for (const invalid of ['javascript:placeholder', 'https://placeholder-user:placeholder-password@example.test', 'file:///placeholder']) expect(() => publicShareUrl(invalid)).toThrow();
 for (const phone of ['123', '+1234567890123456', 'placeholder-user', '0 (123) 456789']) expect(() => whatsAppMessageUrl(phone, text)).toThrow('INVALID_PHONE');
});
it('opens the local system share chooser when WhatsApp is absent or the native query fails', async () => {
 for (const check of [vi.fn().mockResolvedValue(false), vi.fn().mockRejectedValue(new Error('synthetic query failure'))]) {
  const share = vi.fn().mockResolvedValue('shared'), openURL = vi.fn();
  const actions = createShareActions({ canOpenURL: check, openURL, share });
  expect(await actions.whatsApp('+12025550199', 'Synthetic message')).toBe('shared');
  expect(share).toHaveBeenCalledWith({ message: 'Synthetic message' }); expect(openURL).not.toHaveBeenCalled();
 }
});
it('uses a WhatsApp composer only after a successful local availability probe and falls back after an opening error', async () => {
 const share = vi.fn().mockResolvedValue('shared'), openURL = vi.fn().mockResolvedValue(undefined);
 const actions = createShareActions({ canOpenURL: vi.fn().mockResolvedValue(true), openURL, share });
 expect(await actions.whatsApp('+12025550199', 'Synthetic message')).toBe('opened');
 expect(new URL(openURL.mock.calls[0][0]).hostname).toBe('wa.me'); expect(share).not.toHaveBeenCalled();
 openURL.mockRejectedValue(new Error('synthetic unavailable app'));
 expect(await actions.whatsApp('+12025550199', 'Synthetic message')).toBe('shared');
 expect(share).toHaveBeenCalledOnce();
});
it('requires an actual clipboard success and never dispatches a stale asynchronous native action after unmount', async () => {
 const copy = vi.fn().mockResolvedValue(false);
 const actions = createShareActions({ copy });
 await expect(actions.copy(url)).rejects.toThrow('COPY_UNAVAILABLE');
 copy.mockResolvedValue(true); expect(await actions.copy(url)).toBe('copied');
 let active = true; const ready = Promise.withResolvers(), openURL = vi.fn(), share = vi.fn();
 const pending = createShareActions({ canOpenURL: () => ready.promise, openURL, share, isActive: () => active }).whatsApp('+12025550199', 'Synthetic');
 active = false; ready.resolve(true); expect(await pending).toBe('cancelled');
 expect(openURL).not.toHaveBeenCalled(); expect(share).not.toHaveBeenCalled();
});
