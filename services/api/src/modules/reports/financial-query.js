import { Prisma } from '@prisma/client';

// Aggregate each journal before joining: joining its individual entries would
// multiply payments/refunds/discounts/costs. Every input is independently scoped.
// PostgreSQL numeric keeps lifetime sums exact beyond bigint/JS integer bounds;
// only the single aggregate row crosses into Node, with integer text amounts.
export const financialQuery = organizationId => Prisma.sql`
 WITH latest_price AS (
  SELECT DISTINCT ON ("repairOrderId") "repairOrderId", "totalMinor"
  FROM "Estimate" WHERE "organizationId" = ${organizationId}::uuid
  ORDER BY "repairOrderId", version DESC
 ), payments AS (
  SELECT "repairOrderId", SUM("amountMinor") AS amount
  FROM "Payment" WHERE "organizationId" = ${organizationId}::uuid GROUP BY "repairOrderId"
 ), refunds AS (
  SELECT "repairOrderId", SUM("amountMinor") AS amount
  FROM "Refund" WHERE "organizationId" = ${organizationId}::uuid GROUP BY "repairOrderId"
 ), discounts AS (
  SELECT "repairOrderId", SUM("amountMinor") AS amount
  FROM "RepairDiscount" WHERE "organizationId" = ${organizationId}::uuid GROUP BY "repairOrderId"
 ), costs AS (
  SELECT r."repairOrderId", -SUM(op."valueDeltaMinor") AS amount
  FROM "StockReservation" r JOIN "ReservationOperation" op
   ON op."reservationId" = r.id AND op."organizationId" = r."organizationId"
  WHERE r."organizationId" = ${organizationId}::uuid
   AND op."organizationId" = ${organizationId}::uuid AND op.action = 'CONSUME'
  GROUP BY r."repairOrderId"
 ), per_order AS (
  SELECT o.status,
   COALESCE(e."totalMinor", o."preliminaryPriceMinor", 0) - COALESCE(d.amount, 0) AS total,
   COALESCE(p.amount, 0) AS paid, COALESCE(f.amount, 0) AS refunded,
   COALESCE(p.amount, 0) - COALESCE(f.amount, 0) AS net,
   COALESCE(c.amount, 0) AS cost
  FROM "RepairOrder" o
  LEFT JOIN latest_price e ON e."repairOrderId" = o.id
  LEFT JOIN payments p ON p."repairOrderId" = o.id
  LEFT JOIN refunds f ON f."repairOrderId" = o.id
  LEFT JOIN discounts d ON d."repairOrderId" = o.id
  LEFT JOIN costs c ON c."repairOrderId" = o.id
  WHERE o."organizationId" = ${organizationId}::uuid
 ), totals AS (
  SELECT
   COALESCE(SUM(total) FILTER (WHERE status = 'DELIVERED'), 0) AS revenue,
   COALESCE(SUM(cost) FILTER (WHERE status IN ('DELIVERED', 'CANCELLED', 'DECLINED')), 0) AS cost,
   COALESCE(SUM(cost) FILTER (WHERE status NOT IN ('DELIVERED', 'CANCELLED', 'DECLINED')), 0) AS wip,
   COALESCE(SUM(paid), 0) AS receipts, COALESCE(SUM(refunded), 0) AS refunds,
   COALESCE(SUM(CASE WHEN status IN ('CANCELLED', 'DECLINED') THEN 0 ELSE GREATEST(total - net, 0) END), 0) AS debt,
   COALESCE(SUM(CASE WHEN status IN ('CANCELLED', 'DECLINED') THEN net ELSE GREATEST(net - total, 0) END), 0) AS credit
  FROM per_order
 )
 SELECT revenue::text AS "revenueMinor", cost::text AS "costMinor",
  wip::text AS "workInProgressCostMinor", receipts::text AS "receiptsMinor",
  refunds::text AS "refundsMinor", debt::text AS "debtMinor", credit::text AS "creditMinor",
  (receipts - refunds)::text AS "netCashMinor", (revenue - cost)::text AS "grossProfitMinor"
 FROM totals
`;
