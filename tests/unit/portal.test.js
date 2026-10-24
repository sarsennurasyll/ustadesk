import { it, expect } from 'vitest';
import { trackingToken, trackingUrl, responseState, money } from '../../apps/customer-web/src/model.js';
it('parses only the bounded capability route and strips unrelated origin paths', () => {
 const token = 'a'.repeat(64);
 expect(trackingToken('/tracking/' + token)).toBe(token);
 expect(trackingToken('/tracking/1234')).toBe(null);
 expect(trackingToken('/tracking/' + token + '/staff')).toBe(null);
 expect(trackingUrl('https://portal.example.test/private?name=secret', token)).toBe('https://portal.example.test/tracking/' + token);
 expect(() => trackingUrl('https://placeholder-user:placeholder-password@portal.example.test', token)).toThrow();
});
it('maps unavailable and retry states and formats exact tiyn', () => {
 expect(responseState(404)).toBe('unavailable');
 expect(responseState(429)).toBe('limited');
 expect(responseState(503)).toBe('error');
 expect(money('1', 'en')).toBe('0.01\u00a0₸');
 expect(money('9007199254740991', 'en')).toBe('90,071,992,547,409.91\u00a0₸');
 expect(money('29', 'ru')).toBe('0,29\u00a0₸');
});
