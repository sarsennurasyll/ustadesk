import { smtpConfiguration, isLoopback } from '../../integration-config.js';
import nodemailer from 'nodemailer';
import { notificationTemplate } from './templates.js';

// SMTP is local by default. Push stays unconfigured even if keys exist in ENV.
export function createDeliveryAdapters(env = process.env) {
 const settings = smtpConfiguration(env);
 const { options, from } = settings;
 const configured = settings.configured && (isLoopback(options.host) || env.NOTIFICATIONS_EXTERNAL_ENABLED === 'true');
 return {
  async email(email, message, id) {
   if (!configured) return { state: 'UNCONFIGURED', errorCode: 'MAIL_UNCONFIGURED' };
   let transport;
   try {
    transport = nodemailer.createTransport(options);
    const result = await transport.sendMail({ from: from || 'UstaDesk <notifications@example.test>', to: email,
     subject: message.subject, text: message.text, messageId: `<${id}@notifications.example.test>` });
    return result.accepted.length ? { state: 'DELIVERED' } : { state: 'RETRY', errorCode: 'MAIL_UNAVAILABLE' };
   } catch { return { state: 'RETRY', errorCode: 'MAIL_UNAVAILABLE' }; }
   finally { transport?.close(); }
  },
  async push() { return { state: 'UNCONFIGURED', errorCode: 'EXPO_UNCONFIGURED' }; },
 };
}
export function whatsappLink(kind, locale, phone) {
 if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error('INVALID_PHONE');
 return `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(notificationTemplate(kind, locale).text)}`;
}
