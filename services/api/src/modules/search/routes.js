import { Router } from 'express';
import { globalSearchSchema } from '@ustadesk/shared';
import { AuthError } from '../auth/service.js';
import { createSearchService } from './service.js';
export function searchRoutes(prisma, secret) {
 const router = Router(), service = createSearchService(prisma, secret);
 router.get('/search', async (req, res) => {
  const parsed = globalSearchSchema.safeParse(req.query);
  if (!parsed.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid search query');
  res.json({ data: await service.search(req.headers.authorization, parsed.data) });
 });
 return router;
}
