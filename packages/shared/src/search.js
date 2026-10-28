import { normalizePhone } from './phone.js';
// A numeric suffix may identify both an order and a phone. Do not discard either.
export function detectQueryType(value) {
 const q = typeof value === 'string' ? value.trim() : '';
 if (!q || q.length > 200) return { type: 'invalid' };
 if (/^UST-\d{4}-\d{1,6}$/i.test(q)) return { type: 'order', number: q.toUpperCase() };
 if (/^\d{15}$/.test(q)) return { type: 'imei', serial: q };
 if (/^\d{1,6}$/.test(q)) return { type: 'order', suffix: q, ...(q.length >= 4 ? { phoneSuffix: q } : {}) };
 if (/^\+?[\d\s().-]+$/.test(q)) {
  const digits = normalizePhone(q).replace(/^\+/, '');
  if (/^\d{4,15}$/.test(digits)) return { type: 'phone', phoneSuffix: digits };
 }
 return [...q].length >= 2 ? { type: 'text', text: q } : { type: 'invalid' };
}
