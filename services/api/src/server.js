import { createDeliveryAdapters } from './modules/notifications/adapters.js';
import { attachSynchronization } from './modules/synchronization/socket.js';
import { startNotificationWorker } from './modules/notifications/worker.js';
import { startAttachmentDeletionWorker } from './modules/attachments/deletion-worker.js';
import { createStorage } from './modules/attachments/storage.js';
import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { parseEnv } from './config.js';
import { createLogger } from './logger.js';
import { createApp } from './app.js';
import { createRecoveryMailer } from './modules/auth/mail.js';
export async function startServer(env = process.env) {
  const config = parseEnv(env);
  const logger = createLogger(config.LOG_LEVEL);
  const prisma = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
  const storage = createStorage(env), mailer = createRecoveryMailer(env);
  const app = createApp({ prisma, logger, jwtAccessSecret: config.JWT_ACCESS_SECRET, recoveryMailer: mailer, invitationMailer: mailer, storage, portalOrigin: config.PORTAL_ORIGIN });
  const server = app.listen(config.PORT, config.HOST);
  try {
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  } catch (err) { await prisma.$disconnect(); throw err; }
  const stopSynchronization = attachSynchronization(server, { prisma, secret: config.JWT_ACCESS_SECRET });
  const stopWorker = startNotificationWorker(prisma, logger, createDeliveryAdapters(env));
  const stopDeletions = startAttachmentDeletionWorker(prisma, logger, storage);
  let closing;
  const shutdown = () => closing ??= (async () => {
    const timeout = setTimeout(() => server.closeAllConnections(), 5000);
    timeout.unref();
    try {
      await stopSynchronization();
      if (server.listening) await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    } finally {
      clearTimeout(timeout);
      await Promise.all([stopWorker(), stopDeletions()]);
      await app.locals.waitForRecovery();
      await prisma.$disconnect();
      process.off('SIGTERM', onSignal);
      process.off('SIGINT', onSignal);
    }
  })();
  const onSignal = () => { shutdown().catch(() => { logger.error({ code: 'SHUTDOWN_FAILED' }, 'Shutdown failed'); process.exitCode = 1; }); };
  process.once('SIGTERM', onSignal);
  process.once('SIGINT', onSignal);
  logger.info({ port: server.address().port }, 'API listening');
  return { server, prisma, shutdown };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().catch(() => { process.stderr.write('API startup failed: check environment and listener configuration\n'); process.exitCode = 1; });
}
