import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
export class AuthError extends Error {
 constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const unauthorized = () => new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
const digest = token => createHash('sha256').update(token).digest('hex');
const memberInclude = { membership: { include: { user: true, organization: true } } };
const publicIdentity = member => ({
 user: { id: member.user.id, name: member.user.name, email: member.user.email },
 organization: { id: member.organization.id, name: member.organization.name },
 membership: { id: member.id, role: member.role },
});
export function createAuthService(prisma, secret, mailer, logger) {
 const recoveries = new Set();
 async function recoverAndDeliver(email) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return;
  const token = randomBytes(48).toString('base64url');
  const reset = await prisma.$transaction(async tx => {
   await lockUser(tx, user.id);
   await tx.passwordReset.updateMany({ where: { userId: user.id, consumedAt: null }, data: { consumedAt: new Date() } });
   return tx.passwordReset.create({ data: { userId: user.id, tokenHash: digest(token), expiresAt: new Date(Date.now() + 900000) } });
  });
  try { await mailer.sendReset(email, token); }
  catch {
   await prisma.passwordReset.update({ where: { id: reset.id }, data: { consumedAt: new Date() } });
   logger?.warn({ code: 'RECOVERY_MAIL_UNAVAILABLE' }, 'Password recovery delivery unavailable');
  }
 }
 function signingSecret() {
  if (!secret || secret.length < 32) throw new Error('JWT_ACCESS_SECRET required (minimum 32 characters)');
  return secret;
 }
 function access(id, userId) {
  return jwt.sign({ sid: id, type: 'access' }, signingSecret(), {
   algorithm: 'HS256', subject: userId, issuer: 'ustadesk', audience: 'ustadesk-api', expiresIn: '15m',
  });
 }
 async function lockUser(tx, userId) {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
 }
 async function issue(tx, member) {
  const id = randomUUID();
  const refreshToken = randomBytes(48).toString('base64url');
  const accessToken = access(id, member.userId);
  await tx.session.create({ data: { id, membershipId: member.id,
   refreshTokenHash: createHash('sha256').update(refreshToken).digest('hex'),
   expiresAt: new Date(Date.now() + 30 * 86400000) } });
  return { ...publicIdentity(member), accessToken, refreshToken };
 }
 function accessClaims(authorization) {
  try {
   if (!/^Bearer [^ ]+$/.test(authorization ?? '')) throw unauthorized();
   const claims = jwt.verify(authorization.slice(7), signingSecret(), { algorithms: ['HS256'], issuer: 'ustadesk', audience: 'ustadesk-api' });
   if (claims.type !== 'access' || typeof claims.sid !== 'string' || !/^[0-9a-f-]{36}$/.test(claims.sid)) throw unauthorized();
   return claims;
  } catch { throw unauthorized(); }
 }
 async function authenticateSession(authorization) {
  const claims = accessClaims(authorization);
  const session = await prisma.session.findUnique({ where: { id: claims.sid }, include: memberInclude });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || !session.membership.active || session.membership.userId !== claims.sub) throw unauthorized();
  return session;
 }
 return {
  async register(input) {
   const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
   try {
    return await prisma.$transaction(async tx => {
     const organization = await tx.organization.create({ data: { name: input.organizationName, settings: { create: {} } } });
     const user = await tx.user.create({ data: { email: input.email, name: input.name, passwordHash } });
     const member = await tx.organizationMember.create({ data: { userId: user.id, organizationId: organization.id, role: 'OWNER' } });
     return issue(tx, { ...member, user, organization });
    });
   } catch (err) {
    if (err.code === 'P2002') throw new AuthError(409, 'EMAIL_EXISTS', 'Email already registered');
    throw err;
   }
  },
  async login(input) {
   const user = await prisma.user.findUnique({ where: { email: input.email } });
   const hash = user?.passwordHash ?? await argon2.hash('placeholder-unknown-account', { type: argon2.argon2id });
   if (!await argon2.verify(hash, input.password) || !user) throw unauthorized();
   return prisma.$transaction(async tx => {
    await lockUser(tx, user.id);
    const current = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
    if (current.passwordHash !== user.passwordHash) throw unauthorized();
    const member = await tx.organizationMember.findFirst({ where: { userId: user.id, active: true }, orderBy: { id: 'asc' }, include: { user: true, organization: true } });
    if (!member) throw unauthorized();
    return issue(tx, member);
   });
  },
  async authenticate(authorization) {
   const session = await authenticateSession(authorization);
   return publicIdentity(session.membership);
  },
  // Socket dispatcher only: bounded live grants, never a cached authorization.
  async authenticateMany(authorizations) {
   if (authorizations.length > 128) throw new Error('Authentication batch limit exceeded');
   const claims = new Map();
   for (const header of authorizations) {
    try { claims.set(header, accessClaims(header)); } catch { /* Invalid credentials are absent from the result. */ }
   }
   if (!claims.size) return new Map();
   const sessions = await prisma.session.findMany({
    where: { id: { in: [...new Set([...claims.values()].map(value => value.sid))] } },
    select: { id: true, revokedAt: true, expiresAt: true, membership: {
     select: { id: true, userId: true, organizationId: true, active: true, role: true },
    } },
   });
   const byId = new Map(sessions.map(session => [session.id, session]));
   const grants = new Map();
   for (const [header, claim] of claims) {
    const session = byId.get(claim.sid), member = session?.membership;
    if (!session || session.revokedAt || session.expiresAt <= new Date() || !member.active || member.userId !== claim.sub) continue;
    // A slow DB read must not extend JWT validity.
    try { accessClaims(header); } catch { continue; }
    grants.set(header, { organization: { id: member.organizationId }, membership: { id: member.id, role: member.role } });
   }
   return grants;
  },
  async switchOrganization(authorization, organizationId) {
   const candidate = await authenticateSession(authorization);
   return prisma.$transaction(async tx => {
    await lockUser(tx, candidate.membership.userId);
    const session = await tx.session.findUniqueOrThrow({ where: { id: candidate.id }, include: memberInclude });
    if (session.revokedAt || session.expiresAt <= new Date() || !session.membership.active) throw unauthorized();
    const member = await tx.organizationMember.findFirst({ where: { userId: session.membership.userId, organizationId, active: true }, include: { user: true, organization: true } });
    if (!member) throw new AuthError(404, 'NOT_FOUND', 'Membership not found');
    await tx.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    return issue(tx, member);
   });
  },
  async refresh({ refreshToken }) {
   const hash = digest(refreshToken);
   const result = await prisma.$transaction(async tx => {
    let used = await tx.refreshUse.findUnique({ where: { hash } });
    let candidate = used
     ? await tx.session.findUnique({ where: { id: used.sessionId }, include: memberInclude })
     : await tx.session.findUnique({ where: { refreshTokenHash: hash }, include: memberInclude });
    if (!candidate) {
     used = await tx.refreshUse.findUnique({ where: { hash } });
     if (used) candidate = await tx.session.findUnique({ where: { id: used.sessionId }, include: memberInclude });
    }
    if (!candidate) return null;
    await lockUser(tx, candidate.membership.userId);
    const session = await tx.session.findUnique({ where: { id: candidate.id }, include: memberInclude });
    // Re-read after the user lock: concurrent rotation must detect the losing replay.
    if (session.refreshTokenHash !== hash || used) {
     await tx.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
     return null; // Commit revocation before returning the error.
    }
    if (session.revokedAt || session.expiresAt <= new Date() || !session.membership.active) return null;
    const next = randomBytes(48).toString('base64url');
    await tx.refreshUse.create({ data: { hash, sessionId: session.id } });
    await tx.session.update({ where: { id: session.id }, data: { refreshTokenHash: digest(next) } });
    return { ...publicIdentity(session.membership), accessToken: access(session.id, session.membership.userId), refreshToken: next };
   });
   if (!result) throw unauthorized();
   return result;
  },
  async sessions(authorization, { page, pageSize }) {
   const session = await authenticateSession(authorization);
   const where = { membershipId: session.membershipId, revokedAt: null, expiresAt: { gt: new Date() } };
   const [items, total] = await prisma.$transaction([
    prisma.session.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize,
     select: { id: true, createdAt: true, expiresAt: true } }),
    prisma.session.count({ where }),
   ]);
   return { items: items.map(item => ({ ...item, current: item.id === session.id })), pagination: { page, pageSize, total } };
  },
  async revoke(authorization, id) {
   const session = await authenticateSession(authorization);
   const result = await prisma.session.updateMany({ where: { id: id ?? session.id, membershipId: session.membershipId }, data: { revokedAt: new Date() } });
   if (!result.count) throw new AuthError(404, 'NOT_FOUND', 'Session not found');
   return { revoked: true };
  },
  async recover({ email }) {
   if (!mailer?.configured) throw new AuthError(503, 'MAIL_UNCONFIGURED', 'Local recovery mail unavailable');
   if (recoveries.size >= 64) throw new AuthError(503, 'RECOVERY_BUSY', 'Local recovery temporarily unavailable');
   // Lookup, token issuance and SMTP are off the HTTP response path for both
   // known and unknown addresses. Accepted never promises successful delivery.
   const work = Promise.resolve().then(() => recoverAndDeliver(email)).catch(() => {
    logger?.warn({ code: 'RECOVERY_WORK_FAILED' }, 'Password recovery processing failed');
   });
   recoveries.add(work);
   work.then(() => recoveries.delete(work), () => recoveries.delete(work));
   return { accepted: true };
  },
  async waitForRecovery() { await Promise.allSettled([...recoveries]); },
  async resetPassword({ token, password }) {
   const candidate = await prisma.passwordReset.findUnique({ where: { tokenHash: digest(token) } });
   if (!candidate || candidate.consumedAt || candidate.expiresAt <= new Date()) throw unauthorized();
   const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
   await prisma.$transaction(async tx => {
    await lockUser(tx, candidate.userId);
    const consumed = await tx.passwordReset.updateMany({ where: { id: candidate.id, consumedAt: null, expiresAt: { gt: new Date() } }, data: { consumedAt: new Date() } });
    if (!consumed.count) throw unauthorized();
    await tx.user.update({ where: { id: candidate.userId }, data: { passwordHash } });
    await tx.passwordReset.updateMany({ where: { userId: candidate.userId, consumedAt: null }, data: { consumedAt: new Date() } });
    await tx.session.updateMany({ where: { membership: { userId: candidate.userId }, revokedAt: null }, data: { revokedAt: new Date() } });
   });
   return { reset: true };
  },
 };
}
