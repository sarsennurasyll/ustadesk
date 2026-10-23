import { it, expect } from 'vitest';
import { validateTransition } from '../../services/api/src/modules/repairs/workflow.js';
it('requires a permitted edge and a privileged return reason', () => {
 expect(validateTransition('ACCEPTED', { status: 'DIAGNOSIS' }, 'TECHNICIAN')).toBe(false);
 expect(validateTransition('QUALITY_CHECK', { status: 'IN_REPAIR', reason: 'Rework' }, 'OWNER')).toBe(true);
 expect(() => validateTransition('QUALITY_CHECK', { status: 'IN_REPAIR' }, 'OWNER')).toThrow('Return reason required');
 expect(() => validateTransition('READY', { status: 'DELIVERED' }, 'TECHNICIAN')).toThrow('Operation not permitted');
 expect(() => validateTransition('ACCEPTED', { status: 'DELIVERED' }, 'OWNER')).toThrow('Transition not permitted');
});
