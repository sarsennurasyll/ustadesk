import { Tabs } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect } from 'expo-router';
import { useSession } from '../../src/auth/runtime.js';
import { useUI } from '../../src/ui/kit.jsx';
const routes = [['index', 'home', 'home-outline'], ['orders', 'orders', 'clipboard-outline'], ['customers', 'customers', 'people-outline'], ['stock', 'stock', 'cube-outline'], ['more', 'more', 'ellipsis-horizontal']];
export default function Layout() {
  const { t, colors } = useUI();
  const { status } = useSession();
  if (status !== "ready") return <Redirect href="/login" />;
  return <>
    <Tabs screenOptions={{ headerStyle: { backgroundColor: colors.surface }, headerTintColor: colors.text, tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border }, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, sceneStyle: { backgroundColor: colors.background } }}>
      {routes.map(([name, title, icon]) => <Tabs.Screen key={name} name={name} options={{ title: t(title), tabBarIcon: ({ color, size }) => <Ionicons name={icon} color={color} size={size} /> }} />)}
    </Tabs>
  </>;
}
