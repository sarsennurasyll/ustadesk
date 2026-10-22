import { Tabs } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import Ionicons from '@expo/vector-icons/Ionicons';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useUI } from '../src/ui/kit.jsx';
const client = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30000 } } });
const routes = [['index', 'home', 'home-outline'], ['orders', 'orders', 'clipboard-outline'], ['customers', 'customers', 'people-outline'], ['stock', 'stock', 'cube-outline'], ['more', 'more', 'ellipsis-horizontal']];
export default function Layout() {
  const { t, colors, mode } = useUI();
  return <QueryClientProvider client={client}>
    <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
    <Tabs screenOptions={{ headerStyle: { backgroundColor: colors.surface }, headerTintColor: colors.text, tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border }, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, sceneStyle: { backgroundColor: colors.background } }}>
      {routes.map(([name, title, icon]) => <Tabs.Screen key={name} name={name} options={{ title: t(title), tabBarIcon: ({ color, size }) => <Ionicons name={icon} color={color} size={size} /> }} />)}
    </Tabs>
  </QueryClientProvider>;
}
