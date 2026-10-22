import { Router } from 'express';
import { organizationIdSchema } from '@ustadesk/shared';
import { AuthError, createAuthService } from '../auth/service.js';
export function organizationRoutes(prisma, secret) {
 const router = Router();
 const service = createAuthService(prisma, secret);
 router.get('/organizations/:id', async (req, res) => {
  const identity = await service.authenticate(req.headers.authorization);
  if (!organizationIdSchema.safeParse(req.params.id).success || req.params.id !== identity.organization.id) throw new AuthError(404, 'NOT_FOUND', 'Organization not found');
  res.json({ data: identity.organization });
 });
 return router;
}
