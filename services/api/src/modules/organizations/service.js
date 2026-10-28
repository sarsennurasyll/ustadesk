import { randomBytes, createHash } from 'node:crypto';
import argon2 from 'argon2';
import { createMemberService } from '../members/service.js';
import { resolveOrganizationPolicies } from './policies.js';
import { AuthError, createAuthService } from '../auth/service.js';
const notFound = () => new AuthError(404, 'NOT_FOUND', 'Resource not found');
const conflict = () => new AuthError(409, 'INVITATION_CONFLICT', 'Invitation unavailable or membership exists');
const digest = token => createHash('sha256').update(token).digest('hex');
const settingsSelect = { policies: true, trackingExpiresInDays: true, locale: true, timeZone: true, requisites: true, publicContact: true, notificationEmail: true, notificationPush: true };
const settingsView = ({ policies, requisites, publicContact, ...settings }) => ({ ...settings, policies: resolveOrganizationPolicies(policies), ...(requisites == null ? {} : { requisites }), ...(publicContact == null ? {} : { publicContact }) });
const memberSelect = { id: true, role: true, active: true, user: { select: { id: true, name: true, email: true } } };
const invitationSelect = { id: true, email: true, role: true, expiresAt: true, consumedAt: true, revokedAt: true, createdAt: true };
export function createOrganizationService(prisma, secret, mailer) {
 const auth = createAuthService(prisma, secret);
 async function scoped(authorization, organizationId, authenticator = auth, expected) {
  const identity = await authenticator.authenticate(authorization);
  if (expected && (identity.user.id !== expected.user.id || identity.membership.id !== expected.membership.id || identity.organization.id !== expected.organization.id)) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
  if (identity.organization.id !== organizationId) throw notFound();
  return identity;
 }
 function allow(identity, roles) {
  if (!roles.includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
 }
 // Reauthenticate the original session/context after serializing owner mutations.
 async function ownerMutation(authorization, organizationId, operation) {
  const identity = await scoped(authorization, organizationId);
  return prisma.$transaction(async tx => {
   await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId}::uuid FOR UPDATE`;
   const current = await scoped(authorization, organizationId, createAuthService(tx, secret), identity);
   allow(current, ['OWNER']);
   return operation(tx, current.membership);
  }, { isolationLevel: 'ReadCommitted' });
 }
 return {
  ...createMemberService(prisma, { scoped, ownerMutation }),
  scoped,
  async organizations(authorization, { page, pageSize }) {
   const identity = await auth.authenticate(authorization);
   const where = { userId: identity.user.id, active: true };
   const [items, total] = await prisma.$transaction([
    prisma.organizationMember.findMany({ where, select: { id: true, role: true, organization: { select: { id: true, name: true } } }, orderBy: { id: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.organizationMember.count({ where }),
   ]);
   return { items, pagination: { page, pageSize, total } };
  },
  async settings(authorization, organizationId) {
   await scoped(authorization, organizationId);
   return settingsView(await prisma.organizationSettings.findUniqueOrThrow({ where: { organizationId }, select: settingsSelect }));
  },
  updateSettings(authorization, organizationId, input) {
   return ownerMutation(authorization, organizationId, async tx => {
    const data = { ...input };
    if (input.policies) {
     const current = await tx.organizationSettings.findUniqueOrThrow({ where: { organizationId }, select: { policies: true } });
     data.policies = resolveOrganizationPolicies({ ...resolveOrganizationPolicies(current.policies), ...input.policies });
    }
    return settingsView(await tx.organizationSettings.update({ where: { organizationId }, data, select: settingsSelect }));
   });
  },
  async invite(authorization, organizationId, input) {
   // Authenticate before disclosing adapter configuration.
   allow(await scoped(authorization, organizationId), ['OWNER']);
   if (!mailer?.configured) throw new AuthError(503, 'MAIL_UNCONFIGURED', 'Local invitation mail unavailable');
   const token = randomBytes(48).toString('base64url');
   const invitation = await ownerMutation(authorization, organizationId, async (tx, member) => {
    if (await tx.organizationMember.findFirst({ where: { organizationId, user: { email: input.email } } })) throw conflict();
    await tx.invitation.updateMany({ where: { organizationId, email: input.email, consumedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    return tx.invitation.create({ data: { ...input, organizationId, createdById: member.id, tokenHash: digest(token), expiresAt: new Date(Date.now() + 86400000) }, select: invitationSelect });
   });
   try { await mailer.sendInvitation(input.email, token); }
   catch (error) {
    await prisma.invitation.update({ where: { id: invitation.id }, data: { revokedAt: new Date() } });
    throw error;
   }
   return invitation;
  },
  revokeInvitation(authorization, organizationId, id) {
   return ownerMutation(authorization, organizationId, async tx => {
    const result = await tx.invitation.updateMany({ where: { id, organizationId }, data: { revokedAt: new Date() } });
    if (!result.count) throw notFound();
    return { revoked: true };
   });
  },
  async accept(authorization, input) {
   const identity = authorization ? await auth.authenticate(authorization) : null;
   const candidate = await prisma.invitation.findUnique({ where: { tokenHash: digest(input.token) } });
   if (!candidate || candidate.consumedAt || candidate.revokedAt || candidate.expiresAt <= new Date()) throw conflict();
   if (identity && identity.user.email !== candidate.email) throw new AuthError(403, 'FORBIDDEN', 'Invitation recipient mismatch');
   if (!identity && (!input.name || !input.password)) throw new AuthError(400, 'VALIDATION_ERROR', 'New account requires name and password');
   if (identity && (input.name || input.password)) throw new AuthError(400, 'VALIDATION_ERROR', 'Existing account accepts token only');
   const passwordHash = identity ? null : await argon2.hash(input.password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
   try {
    return await prisma.$transaction(async tx => {
     await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${candidate.organizationId}::uuid FOR UPDATE`;
     if (identity) {
      const current = await scoped(authorization, identity.organization.id, createAuthService(tx, secret), identity);
      if (current.user.email !== candidate.email) throw new AuthError(403, 'FORBIDDEN', 'Invitation recipient mismatch');
     }
     const consumed = await tx.invitation.updateMany({ where: { id: candidate.id, consumedAt: null, revokedAt: null, expiresAt: { gt: new Date() }, createdBy: { active: true, role: 'OWNER' } }, data: { consumedAt: new Date() } });
     if (!consumed.count) throw conflict();
     // Existing accounts require their authenticated session, never just the emailed token.
     const user = identity ? { id: identity.user.id } : await tx.user.create({ data: { email: candidate.email, name: input.name, passwordHash } });
     return tx.organizationMember.create({ data: { userId: user.id, organizationId: candidate.organizationId, role: candidate.role }, select: memberSelect });
    }, { isolationLevel: 'ReadCommitted' });
   } catch (error) {
    if (error.code === 'P2002') throw conflict();
    throw error;
   }
  },
 };
}
