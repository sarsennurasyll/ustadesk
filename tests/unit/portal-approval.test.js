import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { approvalCapability, decisionAttempt, approvalMessages } from '../../apps/customer-web/src/approval.js';
import { staffDocumentId } from '../../apps/mobile/src/repairs/document-qr.js';
it('staff scanner accepts only the opaque document locator', () => {
 const id = randomUUID();
 expect(staffDocumentId('ustadesk:document:' + id)).toBe(id);
 expect(staffDocumentId('https://portal.example.test/tracking/' + 'a'.repeat(64))).toBeNull();
 expect(staffDocumentId('ustadesk:document:../../secret')).toBeNull();
});
it('accepts only a separate approval route with a fragment capability', () => {
 const id = randomUUID(), token = 'a'.repeat(64);
 expect(approvalCapability('/approval/' + id, '#' + token)).toEqual({ id, token });
 expect(approvalCapability('/tracking/' + token, '#' + token)).toBeNull();
 expect(approvalCapability('/approval/' + id, '?token=' + token)).toBeNull();
 expect(approvalCapability('/approval/' + id, '#bad')).toBeNull();
});
it('retains decision identity after a lost response but replaces it on edits or version changes', () => {
 const first = decisionAttempt(null, 1, 'APPROVE', ' test ', randomUUID);
 expect(first.payload.comment).toBe('test');
 expect(decisionAttempt(first, 1, 'APPROVE', 'test', randomUUID)).toBe(first);
 expect(decisionAttempt(first, 2, 'APPROVE', 'test', randomUUID).payload.requestId).not.toBe(first.payload.requestId);
 expect(decisionAttempt(first, 1, 'REJECT', 'test', randomUUID).payload.requestId).not.toBe(first.payload.requestId);
 expect(decisionAttempt(first, 1, 'APPROVE', 'changed', randomUUID).payload.requestId).not.toBe(first.payload.requestId);
 for (const locale of ['ru', 'kk', 'en']) expect(approvalMessages[locale].CLARIFICATION).toBeTruthy();
});
