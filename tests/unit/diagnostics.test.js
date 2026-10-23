import { it, expect } from 'vitest';
import { diagnosticCreateSchema } from '@ustadesk/shared';
it('normalizes diagnostic findings and rejects invalid or privileged fields', () => {
 const input = { repairOrderId: '7b3aedbe-38a3-420b-8f99-f30a72a13865', findings: '  Connector failure  ', outcome: 'REPAIRABLE' };
 expect(diagnosticCreateSchema.parse(input).findings).toBe('Connector failure');
 expect(diagnosticCreateSchema.safeParse({ ...input, findings: ' ' }).success).toBe(false);
 expect(diagnosticCreateSchema.safeParse({ ...input, actorId: input.repairOrderId }).success).toBe(false);
 expect(diagnosticCreateSchema.safeParse({ ...input, outcome: 'unknown' }).success).toBe(false);
});
