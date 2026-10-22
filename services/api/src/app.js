import express from 'express';
import { healthResponseSchema } from '@ustadesk/shared';
export function createApp({ prisma, logger }) {
  const app = express();
  app.disable('x-powered-by');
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
  app.use((req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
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
