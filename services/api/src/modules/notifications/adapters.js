import nodemailer from 'nodemailer';
import { notificationTemplate } from './templates.js';

// No DNS resolution and no external push client, even if keys exist in ENV.
export function createDeliveryAdapters(env = process.env) {
 const host = env.SMTP_HOST, port = Number(env.SMTP_PORT);
 const configured = ['127.0.0.1', '::1', 'localhost'].includes(host) && Number.isInteger(port) && port > 0 && port <= 65535;
 return {
  async email(email, message, id) {
   if (!configured) return { state: 'UNCONFIGURED', errorCode: 'MAIL_UNCONFIGURED' };
   const transport = nodemailer.createTransport({ host, port, secure: false, ignoreTLS: true,
    connectionTimeout: 3000, greetingTimeout: 3000, socketTimeout: 5000 });
   try {
    const result = await transport.sendMail({ from: 'UstaDesk <notifications@example.test>', to: email,
     subject: message.subject, text: message.text, messageId: `<${id}@notifications.example.test>` });
    return result.accepted.length ? { state: 'DELIVERED' } : { state: 'RETRY', errorCode: 'MAIL_UNAVAILABLE' };
   } catch { return { state: 'RETRY', errorCode: 'MAIL_UNAVAILABLE' }; }
   finally { transport.close(); }
  },
  async push() { return { state: 'UNCONFIGURED', errorCode: 'EXPO_UNCONFIGURED' }; },
 };
}
export function whatsappLink(kind, locale, phone) {
 if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error('INVALID_PHONE');
 return `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(notificationTemplate(kind, locale).text)}`;
}
