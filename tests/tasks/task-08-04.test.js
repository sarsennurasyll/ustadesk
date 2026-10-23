import { once } from 'node:events';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
import { createApiClient } from '../../packages/shared/src/client.js';
import { createSynchronization } from '../../apps/mobile/src/synchronization/controller.js';
import { createSessionController } from '../../apps/mobile/src/auth/session.js';
let h, server, api;
beforeAll(async () => {
 h = await repairHarness(); server = h.app.listen(0, '127.0.0.1'); await once(server, 'listening');
 api = createApiClient(`http://127.0.0.1:${server.address().port}`);
});
afterAll(async () => { server?.closeAllConnections(); await new Promise(resolve => server?.close(resolve)); await h?.close(); });
function fixture() {
 const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false, networkMode: 'always' } } });
 let reads = 0;
 const key = ['repairs', h.actor.organization.id, 'workspace'];
 const observer = new QueryObserver(client, { queryKey: key, queryFn: async () => {
  reads++;
  return (await api.get('/api/v1/repairs/workspace', { headers: { Authorization: `Bearer ${h.actor.accessToken}` } })).data.data;
 } });
 const unsubscribe = observer.subscribe(() => {});
 const sync = createSynchronization({ queryClient: client, organizationId: h.actor.organization.id });
 return { client, key, sync, reads: () => reads, close() { sync.stop(); unsubscribe(); client.clear(); } };
}
it('reconnect fetches real REST snapshots despite infinitely fresh cached data', async () => {
 const f = fixture();
 try {
  await f.sync.ready();
  const first = f.client.getQueryData(f.key);
  const order = (await h.create()).body.data;
  expect(f.client.getQueryData(f.key)).toEqual(first);
  f.sync.offline(); await f.sync.ready();
  expect(f.client.getQueryData(f.key).items.some(row => row.id === order.id)).toBe(true);
  expect(f.reads()).toBeGreaterThan(1);
  expect(f.sync.store.getState().state).toBe('ready');
 } finally { f.close(); }
});
it('deduplicates sequence per connection, accepts new versions of the same event and marks inactive data stale', async () => {
 const f = fixture();
 try {
  await f.sync.ready();
  const other = ['repairs', h.foreign.organization.id];
  f.client.setQueryData(other, 'foreign');
  const inactive = ['notifications', h.actor.organization.id, 2]; f.client.setQueryData(inactive, []);
  const event = { sequence: 1, eventId: 'same', topics: ['repairs', 'notifications'] };
  await f.sync.invalidate(event); const count = f.reads();
  await f.sync.invalidate(event); expect(f.reads()).toBe(count);
  await f.sync.invalidate({ ...event, sequence: 2 }); expect(f.reads()).toBe(count + 1);
  expect(f.client.getQueryState(inactive).isInvalidated).toBe(true);
  expect(f.client.getQueryState(other).isInvalidated).toBe(false);
  await f.sync.ready(); await f.sync.invalidate(event); expect(f.reads()).toBe(count + 3);
 } finally { f.close(); }
});
it('retains cached data on real network failure and recovers without clearing the cache', async () => {
 const f = fixture();
 try {
  await f.sync.ready(); const snapshot = f.client.getQueryData(f.key);
  f.client.setQueryDefaults(['repairs'], { retry: false });
  const observer = new QueryObserver(f.client, { queryKey: ['inventory', h.actor.organization.id], queryFn: () => createApiClient('http://127.0.0.1:1').get('/'), retry: false });
  const unsubscribe = observer.subscribe(() => {});
  try {
   await f.sync.ready(); expect(f.sync.store.getState().state).toBe('cachedError');
   expect(f.client.getQueryData(f.key)).toEqual(snapshot);
  } finally { unsubscribe(); f.client.removeQueries({ queryKey: ['inventory'] }); }
  await f.sync.ready(); expect(f.sync.store.getState().state).toBe('ready');
 } finally { f.close(); }
});
it('refreshes socket credentials through real auth and keeps tokens outside observable state', async () => {
 let saved = JSON.stringify({ accessToken: h.actor.accessToken, refreshToken: h.actor.refreshToken });
 const session = createSessionController({ client: api, storage: { read: async () => saved, write: async value => { saved = value; }, remove: async () => { saved = null; } } });
 await session.bootstrap();
 const [a, b] = await Promise.all([session.socketCredentials(), session.socketCredentials()]);
 expect(a).toEqual(b); expect(a.accessToken).toBeTypeOf('string');
 expect(JSON.stringify(session.store.getState())).not.toContain(a.accessToken);
 expect((await api.get('/api/v1/auth/me', { headers: { Authorization: `Bearer ${a.accessToken}` } })).status).toBe(200);
 await session.logout(); await expect(session.socketCredentials()).rejects.toThrow('AUTH_REQUIRED');
});
