import axios from 'axios';
export function apiBaseUrl(value = 'http://localhost:3000') {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('API URL must be an HTTP origin');
  return url.origin;
}
export function createApiClient(baseURL) { return axios.create({ baseURL: apiBaseUrl(baseURL), timeout: 10000, headers: { Accept: 'application/json' } }); }
export const api = createApiClient(process.env.EXPO_PUBLIC_API_URL);
export async function fetchHealth(client = api) {
  const { data } = await client.get('/health');
  if (data?.status !== 'ok' || data?.database !== 'ok') throw new Error('Invalid health response');
  return data;
}
