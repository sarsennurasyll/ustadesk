import { randomBytes, createHash } from 'node:crypto';
import { AuthError } from '../auth/service.js';

// Caller owns the transaction and its live tenant/role/repair lock checks.
// The raw capability is returned once; persistence/audit only retain identifiers and a hash.
export async function createTrackingLink(tx, { organizationId, repairOrderId, origin, expiresInDays }) {
 if (expiresInDays === undefined) {
  const settings = await tx.organizationSettings.findUnique({ where: { organizationId }, select: { trackingExpiresInDays: true } });
  expiresInDays = settings?.trackingExpiresInDays ?? 30;
 }
 if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 30) throw new AuthError(503, 'TRACKING_UNAVAILABLE', 'Tracking configuration unavailable');
 const token = randomBytes(32).toString('hex');
 const row = await tx.publicTrackingToken.create({ data: { organizationId, repairOrderId,
  tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + expiresInDays * 86400000) } });
 return { trackingId: row.id, link: { token, url: origin + '/tracking/' + token } };
}
