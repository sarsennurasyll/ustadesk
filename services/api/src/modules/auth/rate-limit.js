import { createHash } from 'node:crypto';
import { AuthError } from './service.js';
// Fixed windows shared by API processes. Identifiers are never persisted raw.
export async function consumeAuthLimit(prisma, scope, identity, max, windowMs = 900000) {
 const key = createHash('sha256').update(`${scope}:${identity}`).digest('hex');
 const rows = await prisma.$queryRaw`
 INSERT INTO "AuthRateLimit" ("key", "count", "expiresAt")
 VALUES (${key}, 1, NOW() + ${windowMs} * INTERVAL '1 millisecond')
 ON CONFLICT ("key") DO UPDATE SET
 "count" = CASE WHEN "AuthRateLimit"."expiresAt" <= NOW() THEN 1 ELSE "AuthRateLimit"."count" + 1 END,
 "expiresAt" = CASE WHEN "AuthRateLimit"."expiresAt" <= NOW() THEN NOW() + ${windowMs} * INTERVAL '1 millisecond' ELSE "AuthRateLimit"."expiresAt" END
 RETURNING "count"`;
 if (rows[0].count > max) throw new AuthError(429, 'RATE_LIMITED', 'Too many authentication requests');
}
