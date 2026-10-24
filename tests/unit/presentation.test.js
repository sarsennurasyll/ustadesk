import { describe, it, expect } from 'vitest';
import { formatMoney, kztToMinor, minorToInput, formatDateTime, formatCalendarDate, documentLabel } from '@ustadesk/shared/presentation';
import { paymentCreateSchema, estimateCreateSchema, inventoryCreateSchema } from '@ustadesk/shared';

describe('exact and localized UI presentation', () => {
 it('formats every tiyn without floating-point loss, including negative aggregates', () => {
  expect(formatMoney('29', 'ru')).toBe('0,29\u00a0₸');
  expect(formatMoney('1234567890123456789', 'en')).toBe('12,345,678,901,234,567.89\u00a0₸');
  expect(formatMoney('-1', 'kk')).toBe('−0,01\u00a0₸');
  expect(formatMoney('-129', 'en')).toBe('−1.29\u00a0₸');
  expect(formatMoney(0, 'ru')).toBe('0,00\u00a0₸');
 });
 it('rejects already-imprecise or malformed API amounts without crashing UI', () => {
  for (const bad of [Number.MAX_SAFE_INTEGER + 1, 0.29, NaN, Infinity, null, undefined, '', '1.2', '1e3']) expect(formatMoney(bad)).toBe('—');
  expect(formatMoney(1n, 'constructor')).toBe('0,01\u00a0₸');
 });
 it('parses both decimal separators exactly and round-trips the safe API boundary', () => {
  for (const [text, minor] of [['0.29', 29], ['12,34', 1234], ['1.', 100], ['1,2', 120], ['0', 0], [' 01.00 ', 100], ['90071992547409.91', Number.MAX_SAFE_INTEGER]]) {
   expect(kztToMinor(text)).toBe(minor);
   expect(kztToMinor(minorToInput(minor))).toBe(minor);
  }
  expect(minorToInput(null)).toBe(''); expect(minorToInput(NaN)).toBe('');
 });
 it('never guesses grouping, rounds extra precision or accepts an unsafe API value', () => {
  for (const text of ['', ' ', '-1', '+1', '1e2', '0.001', '1,234', '1 000', '1,000.00', 'NaN', '90071992547409.92', '9999999999999999999']) expect(Number.isNaN(kztToMinor(text))).toBe(true);
 });
 it('keeps shared payment/estimate/inventory contracts in integer tiyn', () => {
  const id = '00000000-0000-4000-8000-000000000001', amountMinor = kztToMinor('0,29');
  expect(paymentCreateSchema.parse({ repairOrderId: id, amountMinor, method: 'CASH', reason: 'Synthetic exact payment' }).amountMinor).toBe(29);
  expect(estimateCreateSchema.parse({ repairOrderId: id, items: [{ type: 'LABOR', description: 'Synthetic work', quantity: 3, unitPriceMinor: amountMinor }], expiresAt: '2030-01-01T00:00:00Z' }).items[0].unitPriceMinor).toBe(29);
  expect(inventoryCreateSchema.parse({ name: 'Synthetic', sku: 'PRESENTATION', purchasePriceMinor: amountMinor, salePriceMinor: kztToMinor('50.01') }).salePriceMinor).toBe(5001);
  expect(paymentCreateSchema.safeParse({ repairOrderId: id, amountMinor: kztToMinor('0.001'), method: 'CASH' }).success).toBe(false);
 });
 it('uses the selected locale and an explicit workshop timezone across day boundaries', () => {
  const value = '2026-10-23T22:15:00Z';
  expect(formatDateTime(value, 'en', 'UTC')).toContain('23 Oct 2026');
  expect(formatDateTime(value, 'en', 'UTC')).toContain('22:15');
  expect(formatDateTime(value, 'ru')).toContain('24 окт.');
  expect(formatDateTime(value, 'ru')).toContain('03:15');
  expect(formatDateTime(value, 'kk')).toContain('қаз.');
  expect(formatDateTime('2026-10-24T03:15:00+05:00', 'en', 'UTC')).toBe(formatDateTime(value, 'en', 'UTC'));
  expect(value).toBe('2026-10-23T22:15:00Z');
 });
 it('does not infer a timezone for ambiguous or invalid dates', () => {
  for (const bad of [null, '', 'invalid', '2026-10-24', '2026-10-24T12:00:00', '2026-99-99T00:00:00Z']) expect(formatDateTime(bad)).toBe('—');
  expect(formatCalendarDate('2026-10-24', 'en')).toBe('24 Oct 2026');
  expect(formatCalendarDate(null)).toBe('—');
  expect(formatCalendarDate('2026-02-30')).toBe('—');
  expect(formatDateTime('2026-10-24T00:00:00Z', 'invalid')).toBe(formatDateTime('2026-10-24T00:00:00Z', 'ru'));
 });
 it('has consistent Kazakh Gregorian month names independent of runtime ICU month data', () => {
  expect(formatCalendarDate('2030-10-24', 'kk')).toBe('24 қаз. 2030');
  expect(formatDateTime('2030-10-23T22:15:00Z', 'kk')).toContain('24 қаз. 2030, 03:15');
  expect(formatCalendarDate('2026-01-01', 'kk')).toBe('01 қаң. 2026');
  expect(formatMoney('1234567890123456789', 'kk')).toBe('12\u00a0345\u00a0678\u00a0901\u00a0234\u00a0567,89\u00a0₸');
 });
 it('localizes all document types and uses a safe unknown-enum fallback', () => {
  for (const locale of ['ru', 'kk', 'en']) for (const type of ['INTAKE','DIAGNOSTIC','ESTIMATE','WORK_COMPLETION','DELIVERY','WARRANTY']) {
   const label = documentLabel(type, 'ru', locale);
   expect(label).not.toContain(type); expect(label).toContain('(');
  }
  expect(documentLabel('DELIVERY', 'ru', 'en')).toBe('Device handover certificate (Russian)');
  expect(documentLabel('UNKNOWN', 'unknown', 'en')).toBe('Document (Language unspecified)');
  expect(documentLabel('constructor', 'constructor', 'constructor')).toBe('Документ (Язык не указан)');
 });
});
