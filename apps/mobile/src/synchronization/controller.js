import { createStore } from 'zustand/vanilla';

// Query owns snapshots. Socket messages only mark them stale; no optimistic writes.
export function createSynchronization({ queryClient, organizationId }) {
 const store = createStore(() => ({ state: 'offline' }));
 let sequence = 0, stopped = false, pending, again = false, connected = false;
 let topics = new Set();
 const matches = query => query.queryKey[1] === organizationId && (!topics.size || topics.has(query.queryKey[0]));
 async function resync(nextTopics = []) {
  if (stopped) return;
  // A full snapshot dominates topic-specific hints until the flight finishes.
  if (!pending) topics = new Set(nextTopics);
  else { again = true; if (!nextTopics.length) topics.clear(); else if (topics.size) nextTopics.forEach(topic => topics.add(topic)); return pending; }
  store.setState({ state: 'loading' });
  pending = (async () => {
   try {
    do {
     again = false;
     await queryClient.invalidateQueries({ predicate: matches }, { cancelRefetch: false, throwOnError: true });
    } while (again && !stopped);
    if (!stopped) store.setState({ state: connected ? 'ready' : 'offline' });
   } catch {
    if (!stopped) store.setState({ state: queryClient.getQueryCache().findAll({ predicate: matches }).some(query => query.state.data !== undefined) ? 'cachedError' : 'error' });
   }
  })().finally(() => { pending = undefined; });
  return pending;
 }
 return {
  store, resync,
  start() { stopped = false; },
  ready() { connected = true; sequence = 0; return resync(); },
  invalidate(event) {
   if (stopped || !Number.isSafeInteger(event?.sequence) || event.sequence <= sequence) return;
   sequence = event.sequence;
   const allowed = Array.isArray(event.topics) ? event.topics.filter(topic => ['repairs', 'notifications', 'inventory'].includes(topic)) : [];
   if (!allowed.length) return;
   return resync(allowed.includes('repairs') ? [...allowed, 'crm', 'finances', 'search'] : allowed);
  },
  offline() { connected = false; if (!stopped) store.setState({ state: 'offline' }); },
  stop() { stopped = true; },
 };
}
