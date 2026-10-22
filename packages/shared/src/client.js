import axios from 'axios';
import { healthResponseSchema } from './index.js';
export function apiBaseUrl(value = 'http://localhost:3000') {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('API URL must be an HTTP origin');
  return url.origin;
}
export function createApiClient(baseURL) { return axios.create({ baseURL: apiBaseUrl(baseURL), timeout: 10000, headers: { Accept: 'application/json' } }); }
export async function fetchHealth(client) {
  const { data } = await client.get('/health');
  return healthResponseSchema.parse(data);
}
