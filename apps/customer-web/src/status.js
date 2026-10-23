const keys = ['ACCEPTED', 'DIAGNOSIS', 'AWAITING_APPROVAL', 'AWAITING_PARTS', 'IN_REPAIR', 'QUALITY_CHECK', 'READY', 'DELIVERED', 'CANCELLED', 'DECLINED'];
const labels = {
 ru: ['Принят', 'На диагностике', 'Ожидает согласования', 'Ожидает запчасти', 'В ремонте', 'На проверке', 'Готов к выдаче', 'Выдан', 'Отменён', 'Отказ от ремонта'],
 kk: ['Қабылданды', 'Диагностикада', 'Келісуді күтуде', 'Бөлшектерді күтуде', 'Жөнделуде', 'Тексерілуде', 'Дайын', 'Берілді', 'Бас тартылды', 'Жөндеуден бас тартылды'],
 en: ['Accepted', 'In diagnosis', 'Awaiting approval', 'Awaiting parts', 'In repair', 'Quality check', 'Ready', 'Delivered', 'Cancelled', 'Repair declined'],
};
export function statusLabel(status, locale) { return labels[locale]?.[keys.indexOf(status)] ?? status; }
