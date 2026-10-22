export function queryState(query) {
  if (query.fetchStatus === 'paused') return 'offline';
  if (query.isPending) return 'loading';
  if (query.isError) return query.data === undefined ? 'error' : 'cachedError';
  if (query.data == null || (Array.isArray(query.data) && !query.data.length)) return 'empty';
  return 'ready';
}
