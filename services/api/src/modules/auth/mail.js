import { smtpConfiguration } from '../../integration-config.js';
import nodemailer from 'nodemailer';
import { AuthError } from './service.js';
// Local default; remote SMTP requires explicit, validated authenticated TLS.
export function createRecoveryMailer(env = process.env) {
 const { configured, options, from } = smtpConfiguration(env);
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
   let transport;
   try {
    transport = nodemailer.createTransport(options);
    const result = await transport.sendMail({ from: from || 'UstaDesk <recovery@example.test>', to: email,
     subject, text });
    if (!result.accepted.length) throw new Error('No accepted recipient');
   } catch { throw new AuthError(503, 'MAIL_UNAVAILABLE', 'Local recovery mail unavailable'); }
   finally { transport?.close(); }
  }
}
