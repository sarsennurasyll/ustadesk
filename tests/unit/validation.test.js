import { describe, expect, it } from 'vitest';
import { moneyMinorSchema, paginationSchema, localeSchema } from '@ustadesk/shared';
describe('shared validation', () => {
  it('preserves exact money boundaries', () => {
    for (const value of [0, 10000, Number.MAX_SAFE_INTEGER]) expect(moneyMinorSchema.parse(value)).toBe(value);
  });
  it('rejects fractions, unsafe values and coercion', () => {
    for (const value of [0.1, -1, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, '10000', null]) expect(moneyMinorSchema.safeParse(value).success).toBe(false);
  });
  it('defaults and bounds pagination', () => {
    expect(paginationSchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    for (const value of [{ page: 0 }, { page: 1.5 }, { pageSize: 101 }]) expect(paginationSchema.safeParse(value).success).toBe(false);
  });
  it('supports all three locales', () => {
    for (const locale of ['ru', 'kk', 'en']) expect(localeSchema.parse(locale)).toBe(locale);
    expect(localeSchema.safeParse('de').success).toBe(false);
  });
});
