import { useEffect } from 'react';
import { AppState } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { QueryClientProvider } from '@tanstack/react-query';
import { session, useSession, queryClient } from '../src/auth/runtime.js';
import { Screen, State, useUI } from '../src/ui/kit.jsx';
import { SynchronizationStatus } from '../src/synchronization/runtime.jsx';
import { usePreferences } from '../src/preferences.js';
import { hydratePreferences } from '../src/preferences-native.js';
export default function RootLayout() {
 const { mode } = useUI();
 const hydrated = usePreferences(state => state.hydrated);
 useEffect(() => { hydratePreferences(); }, []);
 if (!hydrated) return null;
 return <><StatusBar style={mode === 'dark' ? 'light' : 'dark'} /><RootContent /></>;
}
function RootContent() {
 const { status } = useSession();
 useEffect(() => { session.bootstrap(); }, []);
 useEffect(() => {
  if (status !== 'ready') return;
  const validate = () => { session.validate().catch(() => {}); };
  const listener = AppState.addEventListener('change', value => { if (value === 'active') validate(); });
  const timer = setInterval(validate, 60000);
  return () => { listener.remove(); clearInterval(timer); };
 }, [status]);
 if (status === 'loading') return <Screen safeArea><State kind="loading" /></Screen>;
 if (status === 'error') return <Screen safeArea><State kind="error" onRetry={() => session.bootstrap()} /></Screen>;
 return <QueryClientProvider client={queryClient}><SynchronizationStatus /><Stack screenOptions={{ headerShown: false }}>
  <Stack.Protected guard={status === 'ready'}><Stack.Screen name="(protected)" /></Stack.Protected>
  <Stack.Protected guard={status === 'anonymous'}><Stack.Screen name="login" /></Stack.Protected>
 </Stack></QueryClientProvider>;
}
