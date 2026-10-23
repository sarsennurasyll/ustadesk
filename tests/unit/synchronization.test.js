import { it, expect } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createSynchronization } from '../../apps/mobile/src/synchronization/controller.js';

it('coalesces concurrent hints and preserves an event arriving during a REST flight', async () => {
 const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
 let release, reads = 0;
 const observer = new QueryObserver(client, { queryKey: ['repairs', 'tenant'], queryFn: async () => { reads++; if (reads === 1) await new Promise(resolve => { release = resolve; }); return reads; } });
 const unsubscribe = observer.subscribe(() => {});
 const sync = createSynchronization({ queryClient: client, organizationId: 'tenant' });
 const first = sync.ready();
 const next = sync.invalidate({ sequence: 1, topics: ['repairs'] });
 release(); await Promise.all([first, next]);
 expect(reads).toBe(2); expect(client.getQueryData(['repairs', 'tenant'])).toBe(2);
 sync.offline(); expect(sync.store.getState().state).toBe('offline');
 sync.stop(); await sync.ready(); expect(reads).toBe(2);
 sync.start(); await sync.ready(); expect(reads).toBe(3);
 unsubscribe(); client.clear();
});

it('ignores malformed events and unknown topics without invalidating another tenant', async () => {
 const client = new QueryClient();
 client.setQueryData(['repairs', 'foreign'], 1);
 client.setQueryData(['repairs', 'tenant'], 2);
 const sync = createSynchronization({ queryClient: client, organizationId: 'tenant' });
 for (const event of [null, {}, { sequence: -1 }, { sequence: 1.5 }, { sequence: 1, topics: ['unknown'] }]) await sync.invalidate(event);
 expect(client.getQueryState(['repairs', 'tenant']).isInvalidated).toBe(false);
 expect(client.getQueryState(['repairs', 'foreign']).isInvalidated).toBe(false);
 sync.stop(); client.clear();
});
