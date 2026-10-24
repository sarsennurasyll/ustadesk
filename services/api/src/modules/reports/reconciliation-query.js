import { Prisma } from '@prisma/client';

// IDs come from the already authorized, bounded item page, never the HTTP query.
// Sum independent journals before joining to avoid movement/operation fanout.
export function reconciliationQuery(organizationId, ids) {
 if (!ids.length) throw new Error('A selected inventory page is required');
 return Prisma.sql`
  WITH page AS (
   SELECT id FROM "InventoryItem"
   WHERE "organizationId" = ${organizationId}::uuid
    AND id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))})
  ), movements AS (
   SELECT m."inventoryItemId", SUM(m.quantity::numeric) AS quantity,
    SUM(m."valueDeltaMinor") AS value
   FROM "StockMovement" m JOIN page p ON p.id = m."inventoryItemId"
   WHERE m."organizationId" = ${organizationId}::uuid GROUP BY m."inventoryItemId"
  ), consumed AS (
   SELECT r."inventoryItemId", SUM(r.quantity::numeric) AS quantity,
    SUM(op."valueDeltaMinor") AS value
   FROM "StockReservation" r JOIN page p ON p.id = r."inventoryItemId"
   JOIN "ReservationOperation" op ON op."reservationId" = r.id
    AND op."organizationId" = r."organizationId"
   WHERE r."organizationId" = ${organizationId}::uuid
    AND op."organizationId" = ${organizationId}::uuid AND op.action = 'CONSUME'
   GROUP BY r."inventoryItemId"
  ), reserved AS (
   SELECT r."inventoryItemId", SUM(r.quantity::numeric) AS quantity
   FROM "StockReservation" r JOIN page p ON p.id = r."inventoryItemId"
   WHERE r."organizationId" = ${organizationId}::uuid AND r.status = 'RESERVED'
   GROUP BY r."inventoryItemId"
  )
  SELECT p.id,
   (COALESCE(m.quantity, 0) - COALESCE(c.quantity, 0))::text AS "ledgerQuantity",
   (COALESCE(m.value, 0) + COALESCE(c.value, 0))::text AS "ledgerValueMinor",
   COALESCE(r.quantity, 0)::text AS "ledgerReservedQuantity"
  FROM page p
  LEFT JOIN movements m ON m."inventoryItemId" = p.id
  LEFT JOIN consumed c ON c."inventoryItemId" = p.id
  LEFT JOIN reserved r ON r."inventoryItemId" = p.id
 `;
}
