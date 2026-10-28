export function normalizePhone(value) {
 const compact = value.replace(/[\s().-]/g, '');
 return /^[78]\d{10}$/.test(compact) ? '+7' + compact.slice(1) : compact;
}
