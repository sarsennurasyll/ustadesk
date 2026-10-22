import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { invitationSchema, invitationAcceptSchema } from '@ustadesk/shared';
import { session, useSession, queryClient } from './runtime.js';
import { employeeAccess } from './session.js';
import { AuthForm } from './form.jsx';
import { Button, Label, State, useUI } from '../ui/kit.jsx';
const get = async (url, signal) => (await session.request({ url, signal })).data.data;
function PagedList({ query, page, setPage, children }) {
 const { t } = useUI();
 if (query.isPending) return <State kind={query.fetchStatus === 'paused' ? 'offline' : 'loading'} />;
 return <>
  {query.fetchStatus === 'paused' && <State kind="offline" />}
  {query.isError && <State kind={query.data ? 'cachedError' : 'error'} onRetry={() => query.refetch()} />}
  {query.data?.items.length === 0 && <State kind="empty" />}
  {query.data?.items.map(children)}
  <Button disabled={page === 1 || query.isFetching} onPress={() => setPage(page - 1)}>{t('previous')}</Button>
  <Button disabled={!query.data || page * 20 >= query.data.pagination.total || query.isFetching} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 </>;
}
function Employees({ identity }) {
 const { t } = useUI();
 const access = employeeAccess(identity);
 const [page, setPage] = useState(1);
 const [role, setRole] = useState('TECHNICIAN');
 const [invited, setInvited] = useState(false);
 const [invitationId, setInvitationId] = useState(null);
 const org = identity.organization.id;
 const base = `/api/v1/organizations/${org}`;
 const key = ['members', org, page];
 const query = useQuery({ queryKey: key, queryFn: ({ signal }) => get(`${base}/members?page=${page}&pageSize=20`, signal) });
 const mutation = useMutation({ mutationFn: ({ id, data }) => session.request({ method: 'patch', url: `${base}/members/${id}`, data }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['members', org] }) });
 const revoke = useMutation({ mutationFn: () => session.request({ method: 'delete', url: `${base}/invitations/${invitationId}` }), onSuccess: () => { setInvitationId(null); setInvited(false); } });
 return <><Label>{t('employees')}</Label>
  <PagedList query={query} page={page} setPage={setPage}>{member => <Employee key={member.id} member={member} writable={access.write} mutation={mutation} />}</PagedList>
  {mutation.isError && <Label>{t('authError')}</Label>}
  {access.write && <>
   <Label>{t('invite')}</Label>
   {['ADMINISTRATOR', 'TECHNICIAN'].map(value => <Button key={value} selected={role === value} onPress={() => setRole(value)}>{t(value)}</Button>)}
   <AuthForm schema={invitationSchema.pick({ email: true })} fields={['email']} onSubmit={async ({ email }) => {
    setInvited(false);
    const response = await session.request({ method: 'post', url: `${base}/invitations`, data: { email, role } });
    setInvitationId(response.data.data.id); setInvited(true);
   }} />
   {invited && <Label>{t('requestAccepted')}</Label>}
   {invitationId && <Button disabled={revoke.isPending} onPress={() => revoke.mutate()}>{t('revokeInvitation')}</Button>}
   {revoke.isError && <Label>{t('authError')}</Label>}
  </>}
 </>;
}
function Employee({ member, writable, mutation }) {
 const { t } = useUI();
 return <><Label>{member.user.name} · {member.user.email} · {t(member.role)} · {t(member.active ? 'active' : 'inactive')}</Label>
  {writable && member.role !== 'OWNER' && <>
   <Button disabled={mutation.isPending} onPress={() => mutation.mutate({ id: member.id, data: { role: member.role === 'TECHNICIAN' ? 'ADMINISTRATOR' : 'TECHNICIAN' } })}>{t('changeRole')}</Button>
   <Button disabled={mutation.isPending} onPress={() => mutation.mutate({ id: member.id, data: { active: !member.active } })}>{t(member.active ? 'deactivate' : 'activate')}</Button>
  </>}
 </>;
}
export function AccessPanel() {
 const { identity } = useSession();
 const { t } = useUI();
 const [page, setPage] = useState(1);
 const [orgPage, setOrgPage] = useState(1);
 const org = identity.organization.id;
 const sessions = useQuery({ queryKey: ['sessions', org, page], queryFn: ({ signal }) => get(`/api/v1/auth/sessions?page=${page}&pageSize=20`, signal) });
 const organizations = useQuery({ queryKey: ['organizations', org, orgPage], queryFn: ({ signal }) => get(`/api/v1/auth/organizations?page=${orgPage}&pageSize=20`, signal) });
 const revoke = useMutation({ mutationFn: async item => {
  if (item.current) return session.logout();
  await session.request({ method: 'delete', url: `/api/v1/auth/sessions/${item.id}` });
 }, onSuccess: () => queryClient.invalidateQueries({ queryKey: ['sessions', org] }) });
 const change = useMutation({ mutationFn: id => session.switchOrganization(id) });
 const logout = useMutation({ mutationFn: () => session.logout() });
 const [accepted, setAccepted] = useState(false);
 return <>
  <Label>{identity.user.name} · {identity.organization.name} · {t(identity.membership.role)}</Label>
  <Button disabled={logout.isPending} onPress={() => logout.mutate()}>{t('logout')}</Button>
  <Label>{t('organizations')}</Label>
  <PagedList query={organizations} page={orgPage} setPage={setOrgPage}>{item => <Button key={item.id} disabled={change.isPending || item.organization.id === org} onPress={() => change.mutate(item.organization.id)}>{item.organization.name}</Button>}</PagedList>
  {change.isError && <Label>{t('authError')}</Label>}
  <Label>{t('accept')}</Label>
  <AuthForm schema={invitationAcceptSchema.pick({ token: true })} fields={['token']} onSubmit={async input => {
   setAccepted(false);
   await session.request({ method: 'post', url: '/api/v1/invitations/accept', data: input });
   await queryClient.invalidateQueries({ queryKey: ['organizations', org] });
   setAccepted(true);
  }} />
  {accepted && <Label>{t('requestAccepted')}</Label>}
  {employeeAccess(identity).read && <Employees key={org} identity={identity} />}
  <Label>{t('sessions')}</Label>
  <PagedList query={sessions} page={page} setPage={setPage}>{item => <Button key={item.id} disabled={revoke.isPending} onPress={() => revoke.mutate(item)}>{t(item.current ? 'currentSession' : 'revokeSession')} · {new Date(item.createdAt).toLocaleString()}</Button>}</PagedList>
  {revoke.isError && <Label>{t('authError')}</Label>}
 </>;
}
