import { RefreshControl } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { api, fetchHealth } from '../../src/api/client.js';
import { queryState } from '../../src/ui/state.js';
import { Screen, State, useUI } from '../../src/ui/kit.jsx';
export default function Home() {
  const { colors } = useUI();
  const query = useQuery({ queryKey: ['health', api.defaults.baseURL], queryFn: () => fetchHealth() });
  return <Screen refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => query.refetch()} tintColor={colors.primary} />}><State kind={queryState(query)} onRetry={() => query.refetch()} /></Screen>;
}
