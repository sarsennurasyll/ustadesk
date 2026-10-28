import { portalOrigin as resolvePortalOrigin } from './portal-config.js';
import { searchRoutes } from './modules/search/routes.js';
import { notificationRoutes } from './modules/notifications/routes.js';
import { trackingRoutes } from './modules/public/routes.js';
import { documentRoutes } from './modules/documents/routes.js';
import { reportRoutes } from './modules/reports/routes.js';
import { paymentRoutes } from './modules/payments/routes.js';
import { inventoryRoutes } from './modules/inventory/routes.js';
import { approvalRoutes } from './modules/approvals/routes.js';
import { estimateRoutes } from './modules/estimates/routes.js';
import { repairRoutes } from './modules/repairs/routes.js';
import { diagnosticRoutes } from './modules/diagnostics/routes.js';
import { attachmentRoutes } from './modules/attachments/routes.js';
import express from 'express';
import { deviceRoutes } from './modules/devices/routes.js';
import { customerRoutes } from './modules/customers/routes.js';
import { organizationRoutes } from './modules/organizations/routes.js';
import { authRoutes } from './modules/auth/routes.js';
import { AuthError } from './modules/auth/service.js';
import { healthResponseSchema } from '@ustadesk/shared';
export function createApp({ prisma, logger, jwtAccessSecret = process.env.JWT_ACCESS_SECRET, recoveryMailer, invitationMailer, storage, portalOrigin = resolvePortalOrigin() }) {
  portalOrigin = resolvePortalOrigin({ ...process.env, PORTAL_ORIGIN: portalOrigin });
  const app = express();
  app.disable('x-powered-by');
  // The portal uses a same-origin /api proxy; no cross-origin grants.
  // Apply before every parser/router, including binary uploads and errors.
  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      'X-Frame-Options': 'DENY',
    });
    next();
  });
  // Authenticate and bound binary uploads before the generic JSON parser.
  app.use('/api/v1', attachmentRoutes(prisma, jwtAccessSecret, storage));
  app.use(express.json({ limit: '1mb' }));
  app.get('/health', async (req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json(healthResponseSchema.parse({ status: 'ok', database: 'ok' }));
    } catch {
      logger.warn({ code: 'DATABASE_UNAVAILABLE' }, 'Health database ping failed');
      res.status(503).json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'Database unavailable' } });
    }
  });
  app.use('/api/v1', trackingRoutes(prisma, jwtAccessSecret, storage, portalOrigin));
  app.use('/api/v1', documentRoutes(prisma, jwtAccessSecret, storage));
  const authentication = authRoutes(prisma, jwtAccessSecret, recoveryMailer, logger);
  app.locals.waitForRecovery = authentication.waitForRecovery;
  app.use('/api/v1', authentication);
  app.use('/api/v1', organizationRoutes(prisma, jwtAccessSecret, invitationMailer));
  app.use('/api/v1', customerRoutes(prisma, jwtAccessSecret));
  app.use('/api/v1', searchRoutes(prisma, jwtAccessSecret));
  app.use('/api/v1', deviceRoutes(prisma, jwtAccessSecret));
  app.use('/api/v1', repairRoutes(prisma, jwtAccessSecret, portalOrigin));
  app.use('/api/v1', approvalRoutes(prisma, jwtAccessSecret, portalOrigin));
  app.use('/api/v1', estimateRoutes(prisma, jwtAccessSecret));
  app.use('/api/v1', diagnosticRoutes(prisma, jwtAccessSecret));
  app.use('/api/v1', reportRoutes(prisma, jwtAccessSecret));
  app.use('/api/v1', paymentRoutes(prisma, jwtAccessSecret));
  app.use('/api/v1', notificationRoutes(prisma, jwtAccessSecret));
  app.use('/api/v1', inventoryRoutes(prisma, jwtAccessSecret));
  app.use((req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof AuthError) return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    const malformed = err.type === 'entity.parse.failed';
    const tooLarge = err.type === 'entity.too.large';
    logger.error({ code: malformed ? 'INVALID_JSON' : tooLarge ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR' }, 'Request failed');
    res.status(malformed ? 400 : tooLarge ? 413 : 500).json({ error: {
      code: malformed ? 'INVALID_JSON' : tooLarge ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR',
      message: malformed ? 'Invalid JSON' : tooLarge ? 'Payload too large' : 'Internal server error',
    } });
  });
  return app;
}
