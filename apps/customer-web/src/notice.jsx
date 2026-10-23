import { messages } from './model.js';
import { createElement } from 'react';
export function Notice({ state, locale }) {
 return createElement('div', { role: 'status', 'aria-live': 'polite' }, state !== 'ready' && messages[locale][state]);
}
