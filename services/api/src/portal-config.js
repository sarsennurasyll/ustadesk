// Trusted deployment configuration only; never derive capability origins from Host/X-Forwarded-*.
export function portalOrigin(env = process.env) {
 const value = env.PORTAL_ORIGIN || (env.NODE_ENV === 'production' ? '' : 'http://127.0.0.1:5173');
 try {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
   (env.NODE_ENV === 'production' && url.protocol !== 'https:')) throw new Error();
  return url.origin;
 } catch { throw new Error('Invalid environment: PORTAL_ORIGIN'); }
}
