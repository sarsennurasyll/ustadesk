import { useEffect, useMemo, useRef } from 'react';
import { AppState, View } from 'react-native';
import { useStore } from 'zustand';
import { io } from 'socket.io-client';
import { session, queryClient, useSession } from '../auth/runtime.js';
import { api } from '../api/client.js';
import { State } from '../ui/kit.jsx';
import { createSynchronization } from './controller.js';

function Connection({ organizationId }) {
 const sync = useMemo(() => createSynchronization({ queryClient, organizationId }), [organizationId]);
 const { state } = useStore(sync.store);
 const retry = useRef(() => sync.resync());
 useEffect(() => {
  sync.start();
  let stopped = false, reconnectTimer, delay = 1000;
  const socket = io(new URL(api.defaults.baseURL).origin, { autoConnect: false,
   auth: callback => { session.socketCredentials().then(credentials => { if (!stopped) callback(credentials); }).catch(() => { if (!stopped) { sync.offline(); callback({}); } }); },
  });
  const reconnect = () => {
   clearTimeout(reconnectTimer);
   reconnectTimer = setTimeout(() => { if (!stopped) socket.connect(); }, delay);
   delay = Math.min(delay * 2, 30000);
  };
  retry.current = () => { sync.resync(); if (!socket.connected) { clearTimeout(reconnectTimer); socket.connect(); } };
  socket.on('sync:ready', () => { delay = 1000; clearTimeout(reconnectTimer); sync.ready(); });
  socket.on('sync:invalidate', event => sync.invalidate(event));
  socket.on('disconnect', reason => { sync.offline(); if (reason === 'io server disconnect' && !stopped) reconnect(); });
  socket.on('connect_error', () => { sync.offline(); if (!socket.active && !stopped) reconnect(); });
  socket.connect();
  const listener = AppState.addEventListener('change', value => {
   if (value === 'active') retry.current();
  });
  return () => { stopped = true; clearTimeout(reconnectTimer); listener.remove(); socket.removeAllListeners(); socket.disconnect(); sync.stop(); };
 }, [sync]);
 if (state === 'ready') return null;
 return <View><State kind={state} onRetry={() => retry.current()} /></View>;
}
export function SynchronizationStatus() {
 const { identity, status } = useSession();
 return status === 'ready' && identity ? <Connection key={identity.organization.id + identity.membership.id} organizationId={identity.organization.id} /> : null;
}
