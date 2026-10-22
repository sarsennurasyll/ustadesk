import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
export class AuthError extends Error {
 constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const unauthorized = () => new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
const publicIdentity = member => ({
 user: { id: member.user.id, name: member.user.name, email: member.user.email },
 organization: { id: member.organization.id, name: member.organization.name },
 membership: { id: member.id, role: member.role },
});
export function createAuthService(prisma, secret) {
 function signingSecret() {
  if (!secret || secret.length < 32) throw new Error('JWT_ACCESS_SECRET required (minimum 32 characters)');
  return secret;
 }
 async function issue(tx, member) {
  const id = randomUUID();
  const refreshToken = randomBytes(48).toString('base64url');
  const accessToken = jwt.sign({ sid: id, type: 'access' }, signingSecret(), {
   algorithm: 'HS256', subject: member.userId, issuer: 'ustadesk', audience: 'ustadesk-api', expiresIn: '15m',
  });
  await tx.session.create({ data: { id, membershipId: member.id,
   refreshTokenHash: createHash('sha256').update(refreshToken).digest('hex'),
   expiresAt: new Date(Date.now() + 30 * 86400000) } });
  return { ...publicIdentity(member), accessToken, refreshToken };
 }
 return {
  async register(input) {
   const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
   try {
    return await prisma.$transaction(async tx => {
     const organization = await tx.organization.create({ data: { name: input.organizationName } });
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
    const member = await tx.organizationMember.findFirst({ where: { userId: user.id, active: true }, orderBy: { id: 'asc' }, include: { user: true, organization: true } });
    if (!member) throw unauthorized();
    return issue(tx, member);
   });
  },
  async authenticate(authorization) {
   let claims;
   try {
    if (!/^Bearer [^ ]+$/.test(authorization ?? '')) throw unauthorized();
    claims = jwt.verify(authorization.slice(7), signingSecret(), { algorithms: ['HS256'], issuer: 'ustadesk', audience: 'ustadesk-api' });
    if (claims.type !== 'access' || typeof claims.sid !== 'string' || !/^[0-9a-f-]{36}$/.test(claims.sid)) throw unauthorized();
   } catch { throw unauthorized(); }
   const session = await prisma.session.findUnique({ where: { id: claims.sid }, include: { membership: { include: { user: true, organization: true } } } });
   if (!session || session.revokedAt || session.expiresAt <= new Date() || !session.membership.active || session.membership.userId !== claims.sub) throw unauthorized();
   return publicIdentity(session.membership);
  },
 };
}
