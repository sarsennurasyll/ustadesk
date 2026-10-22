import { Tabs } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect } from 'expo-router';
import { useSession } from '../../src/auth/runtime.js';
import { useUI } from '../../src/ui/kit.jsx';
const routes = [['index', 'home', 'home-outline'], ['orders', 'orders', 'clipboard-outline'], ['customers', 'customers', 'people-outline'], ['stock', 'stock', 'cube-outline'], ['more', 'more', 'ellipsis-horizontal']];
export default function Layout() {
  const { t, colors, mode } = useUI();
  const { status } = useSession();
  if (status !== "ready") return <Redirect href="/login" />;
  return <>
    <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
    <Tabs screenOptions={{ headerStyle: { backgroundColor: colors.surface }, headerTintColor: colors.text, tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border }, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, sceneStyle: { backgroundColor: colors.background } }}>
      {routes.map(([name, title, icon]) => <Tabs.Screen key={name} name={name} options={{ title: t(title), tabBarIcon: ({ color, size }) => <Ionicons name={icon} color={color} size={size} /> }} />)}
    </Tabs>
  </>;
}
