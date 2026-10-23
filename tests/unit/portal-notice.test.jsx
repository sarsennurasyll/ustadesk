import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Notice } from '../../apps/customer-web/src/notice.jsx';
import { messages } from '../../apps/customer-web/src/model.js';
import { statusLabel } from '../../apps/customer-web/src/status.js';
it('renders loading, expired/revoked, network error and rate limit notices in each locale', () => {
 for (const locale of ['ru', 'kk', 'en']) {
  for (const state of ['loading', 'unavailable', 'error', 'limited']) {
   const html = renderToStaticMarkup(createElement(Notice, { locale, state }));
   expect(html).toContain(messages[locale][state]);
   expect(html).toContain('aria-live="polite"');
  }
 }
 expect(statusLabel('READY', 'kk')).toBe('Дайын');
 expect(statusLabel('READY', 'en')).toBe('Ready');
 expect(renderToStaticMarkup(createElement(Notice, { locale: 'ru', state: 'ready' }))).not.toContain(messages.ru.loading);
});
