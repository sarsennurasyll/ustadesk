import { randomInt } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { customerCreateSchema, customerUpdateSchema, customerListSchema } from '@ustadesk/shared';
const suffix = String(randomInt(1000000, 9999997));
const digits = '701' + suffix;
const phone = '+' + '7' + digits;
const local = '8' + digits;
describe('customer validation', () => {
 it('normalizes KZ and preserves international numbers', () => {
  for (const inputPhone of [local, '7' + digits, '+7 (' + digits.slice(0, 3) + ') ' + suffix]) expect(customerCreateSchema.parse({ name: ' Test ', phone: inputPhone }).phone).toBe(phone);
  expect(customerCreateSchema.parse({ name: 'Test', phone: '+44 20 1234 5678' }).phone).toBe('+442012345678');
 });
 it('rejects ambiguous phones and mass assignment', () => {
  for (const inputPhone of ['123', 'phone' + digits, '+' + phone, '02012345678']) expect(customerCreateSchema.safeParse({ name: 'Test', phone: inputPhone }).success).toBe(false);
  expect(customerUpdateSchema.safeParse({}).success).toBe(false);
  expect(customerUpdateSchema.safeParse({ organizationId: 'foreign' }).success).toBe(false);
  expect(customerListSchema.safeParse({ pageSize: '101' }).success).toBe(false);
 });
});
