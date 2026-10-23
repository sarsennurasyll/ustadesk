import QRCode from 'qrcode';
export function trackingToken(path) {
 return /^\/tracking\/([a-f0-9]{64})\/?$/.exec(path)?.[1] ?? null;
}
export function trackingUrl(origin, token) {
 if (!trackingToken('/tracking/' + token)) throw new Error('Invalid tracking token');
 const url = new URL(origin);
 if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid portal origin');
 return url.origin + '/tracking/' + token;
}
export async function trackingQr(origin, token) {
 return QRCode.toDataURL(trackingUrl(origin, token), { errorCorrectionLevel: 'M', margin: 4, width: 320 });
}
export function responseState(status) {
 return status === 404 ? 'unavailable' : status === 429 ? 'limited' : 'error';
}
export function money(minor, locale = 'ru') {
 const value = BigInt(minor);
 return (value / 100n).toLocaleString(locale) + '.' + (value % 100n).toString().padStart(2, '0') + ' KZT';
}
export const messages = {
 ru: { expectedAt: 'Ожидаемый срок', history: 'История статусов', title: 'Ваш ремонт', loading: 'Загрузка…', unavailable: 'Ссылка недействительна, истекла или отозвана. Обратитесь в мастерскую.', limited: 'Слишком много запросов. Повторите позже.', error: 'Не удалось загрузить данные.', retry: 'Обновить', estimate: 'Смета', approved: 'Согласована', proposed: 'Предложена, не согласована', empty: 'Пока нет данных', photos: 'Разрешённые фотографии', documents: 'Разрешённые документы', qr: 'QR отслеживания', status: 'Статус' },
 kk: { expectedAt: 'Күтілетін мерзім', history: 'Күйлер тарихы', title: 'Жөндеуіңіз', loading: 'Жүктелуде…', unavailable: 'Сілтеме жарамсыз, мерзімі өткен немесе қайтарылған. Шеберханаға хабарласыңыз.', limited: 'Сұрау тым көп. Кейін қайталаңыз.', error: 'Деректер жүктелмеді.', retry: 'Жаңарту', estimate: 'Смета', approved: 'Келісілген', proposed: 'Ұсынылған, келісілмеген', empty: 'Әзірге дерек жоқ', photos: 'Рұқсат етілген фотосуреттер', documents: 'Рұқсат етілген құжаттар', qr: 'Бақылау QR', status: 'Күйі' },
 en: { expectedAt: 'Expected completion', history: 'Status history', title: 'Your repair', loading: 'Loading…', unavailable: 'This link is invalid, expired or revoked. Contact the workshop.', limited: 'Too many requests. Try again later.', error: 'Unable to load data.', retry: 'Refresh', estimate: 'Estimate', approved: 'Approved', proposed: 'Proposed, awaiting approval', empty: 'No data yet', photos: 'Shared photos', documents: 'Shared documents', qr: 'Tracking QR', status: 'Status' },
};
