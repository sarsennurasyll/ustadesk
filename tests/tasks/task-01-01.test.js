import { describe, expect, it } from 'vitest';
import { memberRoleSchema, organizationIdSchema, moneyMinorSchema, paginationSchema } from '@ustadesk/shared';
describe('01-01 shared contracts', () => {
  it('validates organization identifiers', () => {
    const id = '5cd13265-b405-4257-b9e9-58b934bccf03';
    expect(organizationIdSchema.parse(id)).toBe(id);
    expect(organizationIdSchema.safeParse('untrusted').success).toBe(false);
  });
  it('accepts staff and excludes customer membership', () => {
    for (const role of ['OWNER', 'ADMINISTRATOR', 'TECHNICIAN']) expect(memberRoleSchema.parse(role)).toBe(role);
    expect(memberRoleSchema.safeParse('CUSTOMER').success).toBe(false);
  });
  it('rejects fractional and negative money', () => {
    expect(moneyMinorSchema.parse(10000)).toBe(10000);
    expect(moneyMinorSchema.safeParse(100.01).success).toBe(false);
    expect(moneyMinorSchema.safeParse(-100).success).toBe(false);
  });
  it('bounds pagination and rejects unknown input', () => {
    expect(paginationSchema.parse({ page: 2, pageSize: 100 })).toEqual({ page: 2, pageSize: 100 });
    expect(paginationSchema.safeParse({ pageSize: 1000 }).success).toBe(false);
    expect(paginationSchema.safeParse({ organizationId: 'untrusted' }).success).toBe(false);
  });
});
