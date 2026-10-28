import { expect, it } from 'vitest';
import { detectQueryType, globalSearchSchema, normalizePhone } from '@ustadesk/shared';
it('distinguishes order, IMEI, normalized phone and multilingual text without losing short numeric matches', () => {
 expect(detectQueryType(' ust-2026-000142 ')).toEqual({ type: 'order', number: 'UST-2026-000142' });
 expect(detectQueryType('142')).toEqual({ type: 'order', suffix: '142' });
 expect(detectQueryType('0142')).toEqual({ type: 'order', suffix: '0142', phoneSuffix: '0142' });
 expect(detectQueryType('490154203237518')).toEqual({ type: 'imei', serial: '490154203237518' });
 expect(detectQueryType('+1 (202) 555-0142')).toEqual({ type: 'phone', phoneSuffix: '12025550142' });
 const phone = '8 (700) 000-00-00';
 expect(detectQueryType(phone).phoneSuffix).toBe(normalizePhone(phone).slice(1));
 expect(detectQueryType('Ұста')).toEqual({ type: 'text', text: 'Ұста' });
});
it('bounds the actual shared request schema and rejects duplicate/forged/one-character text input', () => {
 expect(globalSearchSchema.parse({ q: ' 0142 ' })).toEqual({ q: '0142', limit: 10 });
 expect(globalSearchSchema.parse({ q: '1', limit: '1' }).limit).toBe(1);
 for (const q of ['', ' ', 'a', 'Ұ', 'x'.repeat(201), ['142', '143']]) expect(globalSearchSchema.safeParse({ q }).success).toBe(false);
 for (const limit of [0, 11, 1.2, 'all']) expect(globalSearchSchema.safeParse({ q: '142', limit }).success).toBe(false);
 expect(globalSearchSchema.safeParse({ q: '142', organizationId: 'forged' }).success).toBe(false);
});
