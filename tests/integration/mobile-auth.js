import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createApiClient } from '@ustadesk/shared/client';
import { QueryClient } from '@tanstack/react-query';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
import { createSessionController } from '../../apps/mobile/src/auth/session.js';
import { testClient } from './database.js';
export async function mobileHarness() {
 const prisma = testClient();
 const app = createApp({ prisma, logger: createLogger('silent') });
 const server = app.listen(0, '127.0.0.1');
 await once(server, 'listening');
 const client = createApiClient(`http://127.0.0.1:${server.address().port}`);
 const input = () => ({ name: 'Synthetic Mobile Owner', email: `mobile-${randomUUID()}@example.test`, password: 'placeholder-mobile-password', organizationName: `Synthetic Mobile Workshop ${randomUUID()}` });
 const post = async (path, data) => (await client.post('/api/v1/' + path, data)).data.data;
 const register = async () => { const credentials = input(); return { credentials, data: await post('auth/register', credentials) }; };
 // A concrete volatile vault for the portable controller; native SecureStore is device-only.
 function controller(seed = null) {
  let value = seed === null ? null : JSON.stringify(seed);
  let clears = 0;
  const cache = new QueryClient();
  const storage = { read: async () => value, write: async next => { value = next; }, remove: async () => { value = null; } };
  const session = createSessionController({ client, storage, clearCache: async () => { clears++; await cache.cancelQueries(); cache.clear(); } });
  return { session, cache, saved: () => value === null ? null : JSON.parse(value), clears: () => clears };
 }
 return { prisma, client, register, controller, post, close: async () => { await new Promise(resolve => server.close(resolve)); await app.locals.waitForRecovery(); await prisma.$disconnect(); } };
}
