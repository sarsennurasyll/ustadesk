const locales = { ru: 'ru-RU', kk: 'kk-KZ', en: 'en-GB' };
export const workshopTimeZone = 'Asia/Almaty';
const languageOf = locale => Object.hasOwn(locales, locale) ? locale : 'ru';
const months = {
 ru: ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'],
 kk: ['қаң.', 'ақп.', 'нау.', 'сәу.', 'мам.', 'мау.', 'шіл.', 'там.', 'қыр.', 'қаз.', 'қар.', 'жел.'],
 en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};
function minorInteger(value) {
 if (typeof value === 'bigint') return value;
 if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : null;
 return typeof value === 'string' && /^-?\d{1,100}$/.test(value) ? BigInt(value) : null;
}
export function minorToInput(value) {
 const minor = minorInteger(value);
 if (minor === null || minor < 0n) return '';
 return (minor / 100n).toString() + '.' + (minor % 100n).toString().padStart(2, '0');
}
// Exact decimal parsing. Grouping, signs, exponents and >2 fractional digits
// are rejected rather than guessed or rounded. API inputs stay safe integers.
export function kztToMinor(text) {
 if (typeof text !== 'string' || !/^\d{1,18}(?:[.,]\d{0,2})?$/.test(text.trim())) return NaN;
 const [whole, fraction = ''] = text.trim().split(/[.,]/);
 const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
 return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : NaN;
}
export function formatMoney(value, locale = 'ru') {
 const minor = minorInteger(value);
 if (minor === null) return '—';
 const absolute = minor < 0n ? -minor : minor;
 // Hermes supports BigInt arithmetic, but not Intl.NumberFormat.format(BigInt).
 // Group the exact integer string; never coerce a large amount to Number.
 const english = languageOf(locale) === 'en';
 const whole = (absolute / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, english ? ',' : '\u00a0');
 return (minor < 0n ? '−' : '') + whole + (english ? '.' : ',') + (absolute % 100n).toString().padStart(2, '0') + '\u00a0₸';
}
function dateParts(value, timeZone, withTime) {
 // Extract Gregorian numeric parts from a widely supported locale. Some runtime
 // ICU bundles resolve kk-KZ yet return placeholder month names such as M10.
 return Object.fromEntries(new Intl.DateTimeFormat('en-GB', { calendar: 'gregory', numberingSystem: 'latn', timeZone, day: '2-digit', month: '2-digit', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' } : {}) }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
}
const dateLabel = (parts, locale) => parts.day + ' ' + months[languageOf(locale)][Number(parts.month) - 1] + ' ' + parts.year;
export function formatDateTime(value, locale = 'ru', timeZone = workshopTimeZone) {
 if (typeof value !== 'string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) return '—';
 const parts = dateParts(value, timeZone, true);
 return dateLabel(parts, locale) + ', ' + parts.hour + ':' + parts.minute + ' ' + parts.timeZoneName;
}
export function formatCalendarDate(value, locale = 'ru') {
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))) return '—';
 if (new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value) return '—';
 return dateLabel(dateParts(value + 'T00:00:00Z', 'UTC', false), locale);
}
const documents = {
 ru: { INTAKE: 'Акт приёма', DIAGNOSTIC: 'Заключение диагностики', ESTIMATE: 'Смета', WORK_COMPLETION: 'Акт выполненных работ', DELIVERY: 'Акт выдачи', WARRANTY: 'Гарантийный талон', unknown: 'Документ', languages: { ru: 'Русский', kk: 'Қазақша', en: 'English' }, unknownLanguage: 'Язык не указан' },
 kk: { INTAKE: 'Қабылдау актісі', DIAGNOSTIC: 'Диагностика қорытындысы', ESTIMATE: 'Смета', WORK_COMPLETION: 'Орындалған жұмыс актісі', DELIVERY: 'Құрылғыны беру актісі', WARRANTY: 'Кепілдік талоны', unknown: 'Құжат', languages: { ru: 'Орысша', kk: 'Қазақша', en: 'Ағылшынша' }, unknownLanguage: 'Тілі көрсетілмеген' },
 en: { INTAKE: 'Intake receipt', DIAGNOSTIC: 'Diagnostic report', ESTIMATE: 'Estimate', WORK_COMPLETION: 'Work completion certificate', DELIVERY: 'Device handover certificate', WARRANTY: 'Warranty certificate', unknown: 'Document', languages: { ru: 'Russian', kk: 'Kazakh', en: 'English' }, unknownLanguage: 'Language unspecified' },
};
export function documentLabel(type, language, locale = 'ru') {
 const dictionary = Object.hasOwn(documents, locale) ? documents[locale] : documents.ru;
 const name = Object.hasOwn(dictionary, type) && typeof dictionary[type] === 'string' && !['unknown', 'unknownLanguage'].includes(type) ? dictionary[type] : dictionary.unknown;
 return name + ' (' + (Object.hasOwn(dictionary.languages, language) ? dictionary.languages[language] : dictionary.unknownLanguage) + ')';
}
