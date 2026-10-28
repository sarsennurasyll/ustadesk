import { expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { searchOptions } from '../../apps/mobile/src/search/model.js';
import { createSynchronization } from '../../apps/mobile/src/synchronization/controller.js';
const identity = { organization: { id: 'tenant' }, membership: { id: 'member', role: 'OWNER' } };
it('uses bounded encoded queries and separates tenant, membership and role caches', () => {
 const option = searchOptions(identity, '+1 (202) 555-0142');
 expect(new URL(option.url, 'http://example.test').searchParams.get('q')).toBe('+1 (202) 555-0142');
 expect(new URL(option.url, 'http://example.test').searchParams.get('limit')).toBe('10');
 expect(option.enabled).toBe(true);
 expect(searchOptions(identity, '').enabled).toBe(false); expect(searchOptions(identity, 'Ұ').enabled).toBe(false);
 for (const changed of [{ ...identity, organization: { id: 'foreign' } }, { ...identity, membership: { id: 'other', role: 'OWNER' } }, { ...identity, membership: { id: 'member', role: 'TECHNICIAN' } }]) {
  expect(searchOptions(changed, '0142').queryKey).not.toEqual(searchOptions(identity, '0142').queryKey);
 }
});
it('invalidates current-tenant search after repair events and leaves foreign search untouched', async () => {
 const client = new QueryClient(); const key = searchOptions(identity, '0142').queryKey;
 const foreign = searchOptions({ ...identity, organization: { id: 'foreign' } }, '0142').queryKey;
 client.setQueryData(key, { repairs: [] }); client.setQueryData(foreign, { repairs: [] });
 const sync = createSynchronization({ queryClient: client, organizationId: 'tenant' });
 try {
  await sync.invalidate({ sequence: 1, topics: ['repairs'] });
  expect(client.getQueryState(key).isInvalidated).toBe(true);
  expect(client.getQueryState(foreign).isInvalidated).toBe(false);
 } finally { sync.stop(); client.clear(); }
});
