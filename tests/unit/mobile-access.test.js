import { describe, it, expect } from 'vitest';
import { employeeAccess } from '../../apps/mobile/src/auth/session.js';
describe('mobile employee controls', () => {
 it.each([
  ['OWNER', { read: true, write: true }], ['ADMINISTRATOR', { read: true, write: false }],
  ['TECHNICIAN', { read: false, write: false }], [undefined, { read: false, write: false }],
 ])('limits controls for %s', (role, expected) => { expect(employeeAccess({ membership: { role } })).toEqual(expected); });
});
