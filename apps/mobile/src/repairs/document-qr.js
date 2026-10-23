export function staffDocumentId(value) {
 return /^ustadesk:document:([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.exec(value)?.[1] ?? null;
}
