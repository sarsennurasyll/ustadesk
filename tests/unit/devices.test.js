import { describe, it, expect } from 'vitest';
import { deviceCreateSchema, deviceUpdateSchema, deviceListSchema } from '@ustadesk/shared';
describe('device wire validation', () => {
 it('trims fields and permits optional serial without accepting secrets', () => {
  const input = { customerId: '00000000-0000-4000-8000-000000000001', type: ' SMARTPHONE ', manufacturer: ' Synthetic ', model: ' Demo ' };
  expect(deviceCreateSchema.parse(input).model).toBe('Demo');
  expect(deviceCreateSchema.safeParse({ ...input, unlockPassword: 'placeholder' }).success).toBe(false);
  expect(deviceUpdateSchema.parse({ serialNumber: null })).toEqual({ serialNumber: null });
  expect(deviceUpdateSchema.safeParse({}).success).toBe(false);
 });
 it('bounds list requests and validates tenant-independent filters', () => {
  expect(deviceListSchema.parse({}).sortBy).toBe('model');
  expect(deviceListSchema.safeParse({ pageSize: '101' }).success).toBe(false);
  expect(deviceListSchema.safeParse({ customerId: 'bad' }).success).toBe(false);
  expect(deviceListSchema.safeParse({ organizationId: 'foreign' }).success).toBe(false);
 });
});
