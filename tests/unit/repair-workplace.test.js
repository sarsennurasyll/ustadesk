import { expect, it } from 'vitest';
import { repairWorkspaceSchema, repairDashboardSchema, repairAssignmentSchema } from '@ustadesk/shared';
import { journalEntries, repairListOptions } from '../../apps/mobile/src/repairs/model.js';
it('validates strict workspace filters and dashboard periods', () => {
 expect(repairWorkspaceSchema.parse({ priority: 'URGENT', overdue: 'true' })).toMatchObject({ page: 1, priority: 'URGENT', overdue: 'true' });
 expect(repairWorkspaceSchema.safeParse({ overdue: 'yes' }).success).toBe(false);
 expect(repairWorkspaceSchema.safeParse({ organizationId: 'forged' }).success).toBe(false);
 expect(repairDashboardSchema.parse({ days: '30' }).days).toBe(30);
 expect(repairDashboardSchema.safeParse({ days: '8' }).success).toBe(false);
 expect(repairAssignmentSchema.safeParse({ assignedMemberId: null }).success).toBe(true);
 expect(repairAssignmentSchema.safeParse({ assignedMemberId: 'bad' }).success).toBe(false);
});
it('uses org, paging and filter identity in mobile query keys and actual request', () => {
 const options = repairListOptions('a', 2, 'UST test', { priority: 'URGENT', status: undefined });
 expect(options.queryKey).not.toEqual(repairListOptions('b', 2, 'UST test', { priority: 'URGENT' }).queryKey);
 expect(options.queryKey).not.toEqual(repairListOptions('a', 2, 'UST test', { priority: 'LOW' }).queryKey);
 const params = new URL(options.url, 'http://localhost').searchParams;
 expect(params.get('search')).toBe('UST test');
 expect(params.get('priority')).toBe('URGENT');
 expect(params.has('status')).toBe(false);
});

it('merges works and status changes into a stable chronological timeline', () => {
 const work = { id: 'b', createdAt: '2026-01-02T00:00:00Z', description: 'Synthetic work' };
 const status = { id: 'a', createdAt: '2026-01-01T00:00:00Z', toStatus: 'DIAGNOSIS' };
 expect(journalEntries({ works: [work], statusHistory: [status] }).map(row => row.id)).toEqual(['a', 'b']);
 expect(journalEntries({ works: [work], statusHistory: [status] })[1].entryType).toBe('work');
 expect(journalEntries(undefined)).toEqual([]);
});
