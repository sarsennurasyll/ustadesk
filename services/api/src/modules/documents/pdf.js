import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { create } from 'fontkit';
const require = createRequire(import.meta.url);
const fonts = ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext'].map(name => {
 const path = require.resolve(`@fontsource/noto-sans/files/noto-sans-${name}-400-normal.woff`);
 return { name, path, font: create(readFileSync(path)) };
});
export const titles = {
 ru: ['Акт приёма устройства', 'Диагностическое заключение', 'Смета ремонта', 'Акт выполненных работ', 'Документ выдачи', 'Гарантийный талон'],
 kk: ['Құрылғыны қабылдау актісі', 'Диагностикалық қорытынды', 'Жөндеу сметасы', 'Орындалған жұмыстар актісі', 'Құрылғыны беру құжаты', 'Кепілдік талоны'],
 en: ['Device intake', 'Diagnostic conclusion', 'Repair estimate', 'Completed work', 'Device delivery', 'Warranty certificate'],
};
export const types = ['INTAKE', 'DIAGNOSTIC', 'ESTIMATE', 'WORK_COMPLETION', 'DELIVERY', 'WARRANTY'];
export function money(value) {
 const amount = BigInt(value);
 return `${amount / 100n}.${(amount % 100n).toString().padStart(2, '0')} KZT`;
}
export async function renderPdf(snapshot) {
 const doc = new PDFDocument({ size: 'A4', margin: 45, info: { Title: titles[snapshot.locale][types.indexOf(snapshot.type)], Author: 'UstaDesk' } });
 const chunks = [];
 const done = new Promise((resolve, reject) => { doc.on('data', chunk => chunks.push(chunk)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
 for (const { name, path } of fonts) doc.registerFont(name, path);
 function line(text, size = 10) {
  const runs = [];
  for (const char of String(text) || ' ') {
   const font = fonts.find(item => item.font.hasGlyphForCodePoint(char.codePointAt(0)))?.name ?? 'latin';
   if (runs.at(-1)?.font === font) runs.at(-1).text += char;
   else runs.push({ font, text: char });
  }
  for (let i = 0; i < runs.length; i++) {
   doc.font(runs[i].font).fontSize(size).text(runs[i].text, { continued: i < runs.length - 1 });
  }
  doc.moveDown(0.4);
 }
 line(titles[snapshot.locale][types.indexOf(snapshot.type)], 18);
 line(snapshot.organization.name, 14);
 line(snapshot.organization.requisites || 'Реквизиты / Деректемелер / Details: —');
 line(`${snapshot.number} | ${snapshot.createdAt}`);
 line(`${snapshot.customer} | ${snapshot.device}`);
 const labels = snapshot.locale === 'kk' ? ['Ақау', 'Жинақтама', 'Күйі', 'Диагностика', 'Жұмыстар', 'Құны', 'Жеңілдік', 'Төленді', 'Қарыз'] : snapshot.locale === 'en' ? ['Issue', 'Accessories', 'Condition', 'Diagnostics', 'Work', 'Total', 'Discount', 'Net paid', 'Debt'] : ['Неисправность', 'Комплектация', 'Состояние', 'Диагностика', 'Работы', 'Стоимость', 'Скидка', 'Оплачено', 'Долг'];
 if (snapshot.type === 'INTAKE') { line(`${labels[0]}: ${snapshot.issue}`); line(`${labels[1]}: ${snapshot.accessories}`); line(`${labels[2]}: ${snapshot.condition}`); }
 if (snapshot.type === 'DIAGNOSTIC') for (const row of snapshot.diagnostics) line(`${labels[3]}: ${row.findings} (${row.outcome})`);
 if (snapshot.type === 'ESTIMATE') {
  line(`Version: ${snapshot.estimate.version}; ${snapshot.estimate.expiresAt}`);
  for (const item of snapshot.estimate.items) line(`${item.description}: ${item.quantity} × ${money(item.unitPriceMinor)} = ${money(item.totalMinor)}`);
  line(snapshot.estimate.risk);
 }
 line(labels[4]);
 for (const work of snapshot.works) line(work);
 line(`${labels[5]}: ${money(snapshot.balance.totalMinor)}`);
 line(`${labels[6]}: ${money(snapshot.balance.discountMinor)}`);
 line(`${labels[7]}: ${money(snapshot.balance.netPaidMinor)}`);
 line(`${labels[8]}: ${money(snapshot.balance.debtMinor)}`);
 if (snapshot.type === 'WARRANTY') line('Условия гарантии / Кепілдік шарттары / Warranty terms: ____________________');
 if (snapshot.type === 'DELIVERY') line('Устройство получил / Құрылғыны алдым / Device received: ____________________');
 line('Сервис / Сервис / Workshop: ____________________');
 line('Клиент / Тапсырыс беруші / Customer: ____________________');
 line('Подпись на бумаге / Қағаздағы қолтаңба / Paper signature');
 // Opaque staff locator only: no public capability or PII in the QR.
 if (doc.y > 660) doc.addPage();
 doc.image(await QRCode.toBuffer(snapshot.qr, { width: 100 }), 45, doc.y, { width: 90 });
 doc.end();
 return done;
}
