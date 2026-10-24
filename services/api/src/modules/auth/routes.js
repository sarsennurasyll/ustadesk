import { Router } from 'express';
import { registerSchema, loginSchema, refreshSchema, recoverySchema, resetPasswordSchema, sessionIdSchema, sessionListSchema } from '@ustadesk/shared';
import { AuthError, createAuthService } from './service.js';
import { consumeAuthLimit } from './rate-limit.js';
import { createRecoveryMailer } from './mail.js';
export function authRoutes(prisma, secret, mailer = createRecoveryMailer(), logger) {
 const router = Router();
 const service = createAuthService(prisma, secret, mailer, logger);
 router.waitForRecovery = () => service.waitForRecovery();
 function parse(schema, value) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid authentication input');
  return parsed.data;
 }
 async function limit(req, action, input) {
  await consumeAuthLimit(prisma, `${action}:ip`, req.ip, 300);
  if (input.email) await consumeAuthLimit(prisma, `${action}:email`, input.email, action === 'recover' ? 5 : 10);
 }
 for (const [path, schema, status] of [['register', registerSchema, 201], ['login', loginSchema, 200]]) {
  router.post(`/auth/${path}`, async (req, res) => {
   await consumeAuthLimit(prisma, `${path}:ip`, req.ip, 300);
   const parsed = schema.safeParse(req.body);
   if (!parsed.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid authentication input');
   if (path === 'login') await consumeAuthLimit(prisma, 'login:email', parsed.data.email, 10);
   res.status(status).json({ data: await service[path](parsed.data) });
  });
 }
 router.get('/auth/me', async (req, res) => {
  res.json({ data: await service.authenticate(req.headers.authorization) });
 });
 for (const [path, schema, method] of [
  ['refresh', refreshSchema, 'refresh'], ['forgot-password', recoverySchema, 'recover'], ['reset-password', resetPasswordSchema, 'resetPassword'],
 ]) {
  router.post(`/auth/${path}`, async (req, res) => {
   // Count malformed attempts as well; never trust proxy headers for the IP.
   await consumeAuthLimit(prisma, `${method}:raw-ip`, req.ip, 300);
   const input = parse(schema, req.body);
   await limit(req, method, input);
   res.status(method === 'recover' ? 202 : 200).json({ data: await service[method](input) });
  });
 }
 router.get('/auth/sessions', async (req, res) => {
  res.json({ data: await service.sessions(req.headers.authorization, parse(sessionListSchema, req.query)) });
 });
 router.delete('/auth/sessions/:id', async (req, res) => {
  res.json({ data: await service.revoke(req.headers.authorization, parse(sessionIdSchema, req.params.id)) });
 });
 router.post('/auth/logout', async (req, res) => {
  // No client session/tenant identifiers are accepted.
  if (req.body && Object.keys(req.body).length) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid authentication input');
  res.json({ data: await service.revoke(req.headers.authorization) });
 });
 return router;
}
