import { it, expect } from 'vitest';
import { documentCreateSchema } from '@ustadesk/shared';
import { money } from '../../services/api/src/modules/documents/pdf.js';
it('formats integer tiyn without floating point loss', () => {
 expect(money('9007199254740991')).toBe('90071992547409.91 KZT');
 expect(money('1')).toBe('0.01 KZT');
 expect(money('0')).toBe('0.00 KZT');
});
it('validates all document types, locales and rejects authority/storage overrides', () => {
 const input = { repairOrderId: '00000000-0000-4000-8000-000000000001', type: 'INTAKE' };
 expect(documentCreateSchema.parse(input).locale).toBe('ru');
 expect(documentCreateSchema.safeParse({ ...input, locale: 'kk' }).success).toBe(true);
 expect(documentCreateSchema.safeParse({ ...input, storageKey: 'foreign' }).success).toBe(false);
 expect(documentCreateSchema.safeParse({ ...input, snapshot: {} }).success).toBe(false);
 expect(documentCreateSchema.safeParse({ ...input, type: 'UNKNOWN' }).success).toBe(false);
});
