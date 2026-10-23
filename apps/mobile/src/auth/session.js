import { createStore } from 'zustand/vanilla';

// Tokens stay in this closure and the native vault, never in observable UI state.
export function createSessionController({ client, storage, clearCache = async () => {} }) {
 const store = createStore(() => ({ status: 'loading', identity: null }));
 let tokens = null;
 let epoch = 0;
 let refreshing;
 let writes = Promise.resolve();
 const persist = value => {
  const next = writes.catch(() => {}).then(() => value ? storage.write(JSON.stringify(value)) : storage.remove());
  writes = next;
  return next;
 };
 async function clear() {
  epoch++;
  tokens = null;
  store.setState({ status: 'anonymous', identity: null });
  const removing = persist(null);
  await clearCache();
  await removing;
 }
 async function adopt(data, version) {
  if (version !== epoch) throw new Error('SESSION_CHANGED');
  const next = { accessToken: data.accessToken, refreshToken: data.refreshToken };
  if (typeof next.accessToken !== 'string' || typeof next.refreshToken !== 'string') throw new Error('INVALID_SESSION');
  try { await persist(next); } catch { await clear(); throw new Error('SESSION_STORAGE_FAILED'); }
  if (version !== epoch) throw new Error('SESSION_CHANGED');
  tokens = next;
  const { user, organization, membership } = data;
  store.setState({ status: 'ready', identity: { user, organization, membership }, notice: null });
  return data;
 }
 async function refresh() {
  if (refreshing) return refreshing;
  const version = epoch;
  const refreshToken = tokens?.refreshToken;
  if (!refreshToken) throw new Error('AUTH_REQUIRED');
  refreshing = (async () => {
   try {
    const response = await client.post('/api/v1/auth/refresh', { refreshToken });
    return await adopt(response.data.data, version);
   } catch (error) {
    if (version === epoch && error.response?.status === 401) await clear();
    throw error;
   }
  })().finally(() => { refreshing = undefined; });
  return refreshing;
 }
 async function request(config) {
  const version = epoch;
  const sent = tokens?.accessToken;
  if (!sent || store.getState().status !== 'ready') throw new Error('AUTH_REQUIRED');
  const send = token => client.request({ ...config, headers: { ...config.headers, Authorization: `Bearer ${token}` } });
  try {
   const response = await send(sent);
   if (version !== epoch) throw new Error('SESSION_CHANGED');
   return response;
  } catch (error) {
   if (error.response?.status !== 401 || version !== epoch) throw error;
   if (tokens?.accessToken === sent) await refresh();
   if (version !== epoch || !tokens) throw new Error('SESSION_CHANGED');
   try {
    const response = await send(tokens.accessToken);
    if (version !== epoch) throw new Error('SESSION_CHANGED');
    return response;
   } catch (retryError) {
    if (retryError.response?.status === 401 && version === epoch) await clear();
    throw retryError;
   }
  }
 }
 return {
  store, request,
  async socketCredentials() {
   // Refresh uses the same single-flight path as REST; tokens never enter UI state.
   await refresh();
   if (!tokens || store.getState().status !== 'ready') throw new Error('AUTH_REQUIRED');
   return { accessToken: tokens.accessToken };
  },
  async bootstrap() {
   const version = epoch;
   store.setState({ status: 'loading', identity: null });
   try {
    const saved = await storage.read();
    if (version !== epoch) return;
    if (!saved) { await clear(); return; }
    try { tokens = JSON.parse(saved); } catch { await clear(); return; }
    if (typeof tokens?.refreshToken !== 'string') { await clear(); return; }
    try {
     const response = await client.get('/api/v1/auth/me', { headers: { Authorization: `Bearer ${tokens.accessToken}` } });
     await adopt({ ...response.data.data, ...tokens }, version);
    } catch (error) {
     if (error.response?.status !== 401) throw error;
     await refresh();
    }
   } catch {
    if (version === epoch) store.setState({ status: 'error', identity: null });
   }
  },
  async login(mode, input) {
   const version = ++epoch;
   await clearCache();
   const response = await client.post(`/api/v1/auth/${mode === 'register' ? 'register' : 'login'}`, input);
   return adopt(response.data.data, version);
  },
  async logout() {
   const accessToken = tokens?.accessToken;
   const clearing = clear();
   let failed = false;
   if (accessToken) {
    try { await client.post('/api/v1/auth/logout', {}, { headers: { Authorization: `Bearer ${accessToken}` } }); }
    catch { failed = true; }
   }
   await clearing;
   if (failed) { store.setState({ notice: 'logoutWarning' }); throw new Error('REMOTE_LOGOUT_UNCONFIRMED'); }
  },
  async switchOrganization(organizationId) {
   const before = epoch;
   const response = await request({ method: 'post', url: '/api/v1/auth/switch-organization', data: { organizationId } });
   if (before !== epoch) throw new Error('SESSION_CHANGED');
   const version = ++epoch;
   tokens = null;
   store.setState({ status: 'loading', identity: null });
   await clearCache();
   return adopt(response.data.data, version);
  },
  async validate() {
   const version = epoch;
   const response = await request({ url: '/api/v1/auth/me' });
   if (version === epoch) store.setState({ identity: response.data.data });
  },
 };
}
export function employeeAccess(identity) {
 const role = identity?.membership?.role;
 return { read: role === 'OWNER' || role === 'ADMINISTRATOR', write: role === 'OWNER' };
}
