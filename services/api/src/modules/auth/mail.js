import nodemailer from 'nodemailer';
import { AuthError } from './service.js';
// Only literal loopback addresses: no DNS aliases or external SMTP delivery.
export function createRecoveryMailer(env = process.env) {
 const host = env.SMTP_HOST;
 const port = Number(env.SMTP_PORT);
 const configured = ['localhost', '127.0.0.1', '::1'].includes(host) && Number.isInteger(port) && port > 0 && port <= 65535;
 return {
  configured,
  sendReset(email, token) {
   return send(email, 'UstaDesk password recovery', `UstaDesk password reset token (expires in 15 minutes):\n${token}\n`);
  },
  sendInvitation(email, token) {
   return send(email, 'UstaDesk employee invitation', `UstaDesk invitation token (expires in 24 hours):\n${token}\n`);
  },
 };
 async function send(email, subject, text) {
   if (!configured) throw new AuthError(503, 'MAIL_UNCONFIGURED', 'Local recovery mail unavailable');
   const transport = nodemailer.createTransport({ host, port, secure: false, ignoreTLS: true,
    connectionTimeout: 3000, greetingTimeout: 3000, socketTimeout: 5000 });
   try {
    const result = await transport.sendMail({ from: 'UstaDesk <recovery@example.test>', to: email,
     subject, text });
    if (!result.accepted.length) throw new Error('No accepted recipient');
   } catch { throw new AuthError(503, 'MAIL_UNAVAILABLE', 'Local recovery mail unavailable'); }
   finally { transport.close(); }
  }
}
