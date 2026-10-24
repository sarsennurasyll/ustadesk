import { AuthError } from '../auth/service.js';
const memberSelect = { id: true, role: true, active: true, user: { select: { id: true, name: true, email: true } } };
const notFound = () => new AuthError(404, 'NOT_FOUND', 'Resource not found');
// Callers authorize the owning history first; lookup is still tenant scoped.
// Only author names are projected, never the broader employee-list relation.
export async function withActorNames(db, organizationId, rows) {
 const ids = [...new Set(rows.map(row => row.actorId).filter(Boolean))];
 const members = ids.length ? await db.organizationMember.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, user: { select: { name: true } } } }) : [];
 const names = new Map(members.map(member => [member.id, member.user.name]));
 return rows.map(row => ({ ...row, actorName: names.get(row.actorId) ?? null }));
}
// Organization module supplies the common tenant boundary and serialized owner policy.
export function createMemberService(prisma, { scoped, ownerMutation }) {
 return {
  async members(authorization, organizationId, { page, pageSize }) {
   const identity = await scoped(authorization, organizationId);
   if (!['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
   const where = { organizationId };
   const [items, total] = await prisma.$transaction([
    prisma.organizationMember.findMany({ where, select: memberSelect, orderBy: { id: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.organizationMember.count({ where }),
   ]);
   return { items, pagination: { page, pageSize, total } };
  },
  updateMember(authorization, organizationId, id, input) {
   return ownerMutation(authorization, organizationId, async tx => {
    const target = await tx.organizationMember.findFirst({ where: { id, organizationId } });
    if (!target) throw notFound();
    if (target.role === 'OWNER') throw new AuthError(403, 'FORBIDDEN', 'Owner membership is protected');
    const member = await tx.organizationMember.update({ where: { id: target.id }, data: input, select: memberSelect });
    if (input.active === false) await tx.session.updateMany({ where: { membershipId: target.id, revokedAt: null }, data: { revokedAt: new Date() } });
    return member;
   });
  },
 };
}
