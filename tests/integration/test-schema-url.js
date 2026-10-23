import { randomUUID } from 'node:crypto';

export function isolatedTestUrl(value) {
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/ustadesk_test') {
    throw new Error('Only dedicated loopback ustadesk_test may contain isolated test schemas');
  }
  url.searchParams.set('schema', 'test_run_' + randomUUID().replaceAll('-', ''));
  return url.toString();
}
