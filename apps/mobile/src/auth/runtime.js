import * as SecureStore from 'expo-secure-store';
import { QueryClient } from '@tanstack/react-query';
import { useStore } from 'zustand';
import { api } from '../api/client.js';
import { createSessionController } from './session.js';
export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30000 }, mutations: { retry: false, networkMode: 'always' } } });
const key = 'ustadesk.session.v1';
export const session = createSessionController({ client: api, storage: {
 read: () => SecureStore.getItemAsync(key),
 write: value => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
 remove: () => SecureStore.deleteItemAsync(key),
}, clearCache: async () => { await queryClient.cancelQueries(); queryClient.clear(); } });
export const useSession = () => useStore(session.store);
