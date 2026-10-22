import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
import { testClient } from '../integration/database.js';
import { createApiClient, fetchHealth } from '@ustadesk/shared/client';
import { apiErrorSchema } from '@ustadesk/shared';
import { translate } from '../../apps/mobile/src/preferences.js';
import { resolveTheme } from '../../apps/mobile/src/ui/theme.js';
const prisma = testClient();
const app = createApp({ prisma, logger: createLogger('silent') });
let server;
beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
});
afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); await prisma.$disconnect(); });
describe('stage 01 foundation acceptance', () => {
  it('shared Axios consumes real Express/PostgreSQL readiness', async () => {
    expect(await fetchHealth(createApiClient(`http://127.0.0.1:${server.address().port}`))).toEqual({ status: 'ok', database: 'ok' });
  });
  it('unknown business routes expose no tenant records', async () => {
    const response = await request(app).get('/api/v1/organizations');
    expect(response.status).toBe(404);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('NOT_FOUND');
  });
  it('malformed JSON uses the common error envelope', async () => {
    const response = await request(app).post('/health').set('Content-Type', 'application/json').send('{');
    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('INVALID_JSON');
  });
  it('mobile languages and themes preserve shell choices', () => {
    expect(['ru', 'kk', 'en'].map(locale => translate(locale, 'orders'))).toEqual(['Заказы', 'Тапсырыстар', 'Orders']);
    expect(resolveTheme('system', 'dark')).toBe('dark');
    expect(resolveTheme('light', 'dark')).toBe('light');
  });
});
