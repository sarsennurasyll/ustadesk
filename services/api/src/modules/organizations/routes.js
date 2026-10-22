import { Router } from 'express';
import { organizationIdSchema, organizationSettingsSchema, invitationSchema, invitationAcceptSchema, memberUpdateSchema, sessionListSchema, switchOrganizationSchema } from '@ustadesk/shared';
import { AuthError, createAuthService } from '../auth/service.js';
import { createRecoveryMailer } from '../auth/mail.js';
import { consumeAuthLimit } from '../auth/rate-limit.js';
import { createOrganizationService } from './service.js';
export function organizationRoutes(prisma, secret, mailer = createRecoveryMailer()) {
 const router = Router();
 const service = createOrganizationService(prisma, secret, mailer);
 const auth = createAuthService(prisma, secret);
 const parse = (schema, value) => {
  const result = schema.safeParse(value);
  if (!result.success) throw new AuthError(400, 'VALIDATION_ERROR', 'Invalid organization input');
  return result.data;
 };
 router.get('/auth/organizations', async (req, res) => res.json({ data: await service.organizations(req.headers.authorization, parse(sessionListSchema, req.query)) }));
 router.post('/auth/switch-organization', async (req, res) => res.json({ data: await auth.switchOrganization(req.headers.authorization, parse(switchOrganizationSchema, req.body).organizationId) }));
 router.post('/invitations/accept', async (req, res) => {
  await consumeAuthLimit(prisma, 'invite-accept:ip', req.ip, 300);
  res.json({ data: await service.accept(req.headers.authorization, parse(invitationAcceptSchema, req.body)) });
 });
 router.param('id', (req, res, next, id) => { parse(organizationIdSchema, id); next(); });
 router.get('/organizations/:id', async (req, res) => res.json({ data: (await service.scoped(req.headers.authorization, req.params.id)).organization }));
 router.get('/organizations/:id/settings', async (req, res) => res.json({ data: await service.settings(req.headers.authorization, req.params.id) }));
 router.patch('/organizations/:id/settings', async (req, res) => res.json({ data: await service.updateSettings(req.headers.authorization, req.params.id, parse(organizationSettingsSchema, req.body)) }));
 router.get('/organizations/:id/members', async (req, res) => res.json({ data: await service.members(req.headers.authorization, req.params.id, parse(sessionListSchema, req.query)) }));
 router.patch('/organizations/:id/members/:memberId', async (req, res) => res.json({ data: await service.updateMember(req.headers.authorization, req.params.id, parse(organizationIdSchema, req.params.memberId), parse(memberUpdateSchema, req.body)) }));
 router.post('/organizations/:id/invitations', async (req, res) => {
  await consumeAuthLimit(prisma, 'invite:ip', req.ip, 300);
  res.status(201).json({ data: await service.invite(req.headers.authorization, req.params.id, parse(invitationSchema, req.body)) });
 });
 router.delete('/organizations/:id/invitations/:invitationId', async (req, res) => res.json({ data: await service.revokeInvitation(req.headers.authorization, req.params.id, parse(organizationIdSchema, req.params.invitationId)) }));
 return router;
}
