import { globalSearchSchema } from '@ustadesk/shared';
export function searchOptions(identity, q) {
 const parsed = globalSearchSchema.safeParse({ q: q ?? '', limit: 10 });
 const value = parsed.success ? parsed.data.q : '';
 return { queryKey: ['search', identity.organization.id, identity.membership.id, identity.membership.role, value],
  enabled: parsed.success, staleTime: 0, gcTime: 60000,
  url: '/api/v1/search?' + new URLSearchParams({ q: value, limit: '10' }) };
}
