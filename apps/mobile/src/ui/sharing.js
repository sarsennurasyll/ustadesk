const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
export function publicShareUrl(value) {
 const url = new URL(value);
 if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('INVALID_SHARE_URL');
 return url.href;
}
export function customerTrackingMessage({ locale, organizationName, orderNumber, device, url }) {
 const workshop = clean(organizationName), number = clean(orderNumber);
 const model = [device?.manufacturer, device?.model].map(clean).filter(Boolean).join(' ');
 const link = publicShareUrl(url);
 const templates = {
  ru: `${workshop}\nЗаказ ${number} · ${model}\nСтатус ремонта: ${link}`,
  kk: `${workshop}\n${number} тапсырысы · ${model}\nЖөндеу күйі: ${link}`,
  en: `${workshop}\nOrder ${number} · ${model}\nRepair status: ${link}`,
 };
 return templates[locale] || templates.ru;
}
export function whatsAppMessageUrl(phone, text) {
 if (typeof phone !== 'string' || !/^\+?[\d\s()-]+$/.test(phone)) throw new Error('INVALID_PHONE');
 const digits = phone.replace(/\D/g, '');
 if (!/^[1-9]\d{6,14}$/.test(digits)) throw new Error('INVALID_PHONE');
 return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(text);
}
export function customerApprovalMessage({ locale, organizationName, orderNumber, device, url }) {
 const workshop = clean(organizationName), number = clean(orderNumber);
 const model = [device?.manufacturer, device?.model].map(clean).filter(Boolean).join(' ');
 const link = publicShareUrl(url);
 const templates = {
  ru: `${workshop}\nЗаказ ${number} · ${model}\nОзнакомьтесь со сметой и выберите решение: ${link}\nПросмотр ссылки не означает согласия.`,
  kk: `${workshop}\n${number} тапсырысы · ${model}\nСметамен танысып, шешіміңізді таңдаңыз: ${link}\nСілтемені қарау келісім болып саналмайды.`,
  en: `${workshop}\nOrder ${number} · ${model}\nReview the estimate and choose your decision: ${link}\nViewing the link is not consent.`,
 };
 return templates[locale] || templates.ru;
}
// Only native I/O crosses this boundary. No external send or delivery receipt.
export function createShareActions({ canOpenURL, openURL, share, copy, isActive = () => true }) {
 const shareMessage = async message => isActive() ? share({ message }) : 'cancelled';
 return {
  async whatsApp(phone, message) {
   let target;
   try { target = whatsAppMessageUrl(phone, message); } catch { return shareMessage(message); }
   let installed = false;
   try { installed = await canOpenURL('whatsapp://send'); } catch { /* Native query unavailable: system share remains usable. */ }
   if (!isActive()) return 'cancelled';
   if (installed) {
    try { await openURL(target); return 'opened'; } catch { /* Composer could not open; offer the local system chooser. */ }
   }
   return shareMessage(message);
  },
  share: shareMessage,
  async copy(url) {
   const value = publicShareUrl(url);
   if (!isActive()) return 'cancelled';
   if (await copy(value) !== true) throw new Error('COPY_UNAVAILABLE');
   return 'copied';
  },
 };
}
