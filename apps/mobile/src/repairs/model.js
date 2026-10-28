import { repairCreateSchema, repairTransitionSchema } from '@ustadesk/shared';
export const canIntake = identity => ['OWNER', 'ADMINISTRATOR'].includes(identity?.membership?.role);
export const repairFormSchema = repairCreateSchema;
export function transitionFormSchema(transitions) {
 return repairTransitionSchema.superRefine((input, context) => {
  const choice = transitions.find(row => row.status === input.status && !row.blockedBy);
  if (!choice) context.addIssue({ code: 'custom', path: ['status'], message: 'Transition unavailable' });
  else if (choice.requiresReason && !input.reason?.trim()) context.addIssue({ code: 'custom', path: ['reason'], message: 'Reason required' });
 });
}
export function journalEntries(journal) {
 return [...(journal?.statusHistory ?? []).map(row => ({ ...row, entryType: 'status' })), ...(journal?.works ?? []).map(row => ({ ...row, entryType: 'work' }))]
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
export function repairListOptions(org, page = 1, search = '', filters = {}) {
 const params = Object.fromEntries(Object.entries({ ...filters, page, pageSize: 20, search }).filter(([, value]) => value !== undefined && value !== ''));
 return { staleTime: 15000, queryKey: ['repairs', org, params], url: '/api/v1/repairs/workspace?' + new URLSearchParams(params) };
}
