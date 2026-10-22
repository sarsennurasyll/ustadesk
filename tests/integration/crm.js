import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { testClient } from './database.js';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
export async function crmHarness() {
 const prisma = testClient();
 const app = createApp({ prisma, logger: createLogger('silent') });
 const call = (actor, method, path, body, target = app) => {
  const req = request(target)[method]('/api/v1' + path);
  if (actor) req.auth(actor.accessToken, { type: 'bearer' });
  return body === undefined ? req : req.send(body);
 };
 const register = async () => {
  const response = await call(null, 'post', '/auth/register', { name: 'Synthetic CRM', organizationName: 'Synthetic Workshop', email: `crm-${randomUUID()}@example.test`, password: 'placeholder-crm-password' });
  if (response.status !== 201) throw new Error(`CRM registration failed: ${response.status}`);
  return response.body.data;
 };
 const actor = await register();
 const foreign = await register();
 return { prisma, app, call, actor, foreign, restart: db => createApp({ prisma: db, logger: createLogger('silent') }), close: () => prisma.$disconnect() };
}
