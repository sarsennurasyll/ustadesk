import { Router } from 'express';
import { registerSchema, loginSchema } from '@ustadesk/shared';
import { AuthError, createAuthService } from './service.js';
export function authRoutes(prisma, secret) {
 const router = Router();
 const service = createAuthService(prisma, secret);
 for (const [path, schema, status] of [['register', registerSchema, 201], ['login', loginSchema, 200]]) {
  router.post(`/auth/${path}`, async (req, res) => {
   const parsed = schema.safeParse(req.body);
   if (!parsed.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid authentication input');
   res.status(status).json({ data: await service[path](parsed.data) });
  });
 }
 router.get('/auth/me', async (req, res) => {
  res.json({ data: await service.authenticate(req.headers.authorization) });
 });
 return router;
}
