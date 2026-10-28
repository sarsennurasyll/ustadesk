import { Prisma } from '@prisma/client';
import { detectQueryType } from '@ustadesk/shared';
const literal = value => value.replace(/[\\%_]/g, '\\$&');

// Parameterized SQL is shared with the real EXPLAIN fixture; no interpolated SQL identifiers.
export function searchQueries({ organizationId, assignedMemberId, q, limit }) {
 const input = detectQueryType(q), text = input.type === 'text' ? '%' + literal(input.text) + '%' : null;
 const customer = input.phoneSuffix ? Prisma.sql`c.phone LIKE ${'%' + input.phoneSuffix}`
  : text ? Prisma.sql`c.name ILIKE ${text}` : Prisma.sql`FALSE`;
 const device = input.type === 'imei' ? Prisma.sql`d."serialNumber" = ${input.serial}`
  : text ? Prisma.sql`(d."serialNumber" ILIKE ${text} OR d.model ILIKE ${text} OR d.manufacturer ILIKE ${text})` : Prisma.sql`FALSE`;
 const order = input.number ? Prisma.sql`r.number = ${input.number}`
  : input.suffix ? Prisma.sql`r.number LIKE ${'%' + input.suffix}`
  : text ? Prisma.sql`(r.number ILIKE ${text} OR r."reportedIssue" ILIKE ${text})` : Prisma.sql`FALSE`;
 const assigned = assignedMemberId ? Prisma.sql`AND r."assignedMemberId" = ${assignedMemberId}::uuid` : Prisma.empty;
 // Mask in PostgreSQL so the technician's result never contains the full phone.
 const phone = assignedMemberId ? Prisma.sql`'••••' || right(c.phone, 4)` : Prisma.sql`c.phone`;
 const repairs = Prisma.sql`
  WITH matched AS (
   SELECT r.id FROM "RepairOrder" r WHERE r."organizationId" = ${organizationId}::uuid ${assigned} AND ${order}
   UNION
   SELECT r.id FROM "Customer" c JOIN "RepairOrder" r ON r."customerId" = c.id AND r."organizationId" = c."organizationId"
    WHERE c."organizationId" = ${organizationId}::uuid ${assigned} AND ${customer}
   UNION
   SELECT r.id FROM "Device" d JOIN "RepairOrder" r ON r."deviceId" = d.id AND r."organizationId" = d."organizationId"
    WHERE d."organizationId" = ${organizationId}::uuid ${assigned} AND ${device}
  )
  SELECT r.id, r.number, r.status, r.priority, r."acceptedAt",
   json_build_object('name', c.name, 'phone', ${phone}) AS customer,
   json_build_object('manufacturer', d.manufacturer, 'model', d.model, 'serialNumber', d."serialNumber") AS device
  FROM matched m JOIN "RepairOrder" r ON r.id = m.id AND r."organizationId" = ${organizationId}::uuid
   JOIN "Customer" c ON c.id = r."customerId" AND c."organizationId" = r."organizationId"
   JOIN "Device" d ON d.id = r."deviceId" AND d."organizationId" = r."organizationId"
  ORDER BY CASE WHEN r.status IN ('DELIVERED', 'CANCELLED', 'DECLINED') THEN 1 ELSE 0 END,
   r."acceptedAt" DESC, r.id ASC LIMIT ${limit}`;
 const customers = Prisma.sql`SELECT c.id, c.name, c.phone, c."archivedAt" FROM "Customer" c
  WHERE c."organizationId" = ${organizationId}::uuid AND ${customer} ORDER BY c.name, c.id LIMIT ${limit}`;
 const devices = Prisma.sql`SELECT d.id, d."customerId", d.manufacturer, d.model, d."serialNumber", d."archivedAt" FROM "Device" d
  WHERE d."organizationId" = ${organizationId}::uuid AND ${device} ORDER BY d.model, d.id LIMIT ${limit}`;
 return { repairs, customers, devices };
}
