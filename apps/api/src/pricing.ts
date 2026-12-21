import { and, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { schema, type Tx } from '@viking/db';
import { pickLane, placeKey, priceLane, type FreightQuote, type RateBasis, type RateLane } from '@viking/domain';

export interface QuoteRequest {
  customerId?: string | null;
  origin: string;
  destination: string;
  vehicleType?: string | null;
  weightKg?: number | null;
  deliveries?: number;
  date: string;
}

export type QuoteResult =
  | { found: false; reason: string }
  | { found: true; lane: RateLane & { origin: string; destination: string }; missing: string }
  | { found: true; lane: RateLane & { origin: string; destination: string }; quote: FreightQuote };

/** Finds the lane that applies to a trip and prices it. */
export async function quoteFreight(tx: Tx, q: QuoteRequest): Promise<QuoteResult> {
  const rows = await tx
    .select({
      id: schema.rateLane.id,
      cardId: schema.rateCard.id,
      cardName: schema.rateCard.name,
      customerId: schema.rateCard.customerId,
      validFrom: schema.rateCard.validFrom,
      origin: schema.rateLane.origin,
      destination: schema.rateLane.destination,
      vehicleType: schema.rateLane.vehicleType,
      basis: schema.rateLane.basis,
      rate: schema.rateLane.rate,
      minCharge: schema.rateLane.minCharge,
      distanceKm: schema.rateLane.distanceKm,
      extraStopCharge: schema.rateLane.extraStopCharge,
    })
    .from(schema.rateLane)
    .innerJoin(schema.rateCard, and(eq(schema.rateCard.id, schema.rateLane.rateCardId), eq(schema.rateCard.tenantId, schema.rateLane.tenantId)))
    .where(
      and(
        eq(schema.rateLane.originKey, placeKey(q.origin)),
        eq(schema.rateLane.destinationKey, placeKey(q.destination)),
        eq(schema.rateCard.status, 'ACTIVE'),
        lte(schema.rateCard.validFrom, q.date),
        or(isNull(schema.rateCard.validTo), gte(schema.rateCard.validTo, q.date)),
        q.customerId ? or(isNull(schema.rateCard.customerId), eq(schema.rateCard.customerId, q.customerId)) : isNull(schema.rateCard.customerId),
      ),
    );
  if (!rows.length) return { found: false, reason: `No rate card has a lane from ${q.origin} to ${q.destination} on ${q.date}` };
  const lane = pickLane(rows.map((r) => ({ ...r, basis: r.basis as RateBasis })), { customerId: q.customerId, vehicleType: q.vehicleType });
  if (!lane) return { found: false, reason: q.vehicleType ? `No rate for a ${q.vehicleType} on this lane` : 'The rates on this lane are for a particular truck type; assign a truck first' };
  const priced = priceLane(lane, { weightKg: q.weightKg, deliveries: q.deliveries });
  if ('missing' in priced) return { found: true, lane, missing: priced.missing };
  return { found: true, lane, quote: priced };
}

/** What a trip offers for pricing: its first pickup, last delivery, truck type and goods weight. */
export async function tripPricingFacts(tx: Tx, tripId: string) {
  const stops = await tx.select({ kind: schema.tripStop.kind, name: schema.tripStop.name, seq: schema.tripStop.seq }).from(schema.tripStop).where(eq(schema.tripStop.tripId, tripId)).orderBy(schema.tripStop.seq);
  const pickups = stops.filter((s) => s.kind === 'PICKUP');
  const deliveries = stops.filter((s) => s.kind === 'DELIVERY');
  const [w] = await tx.select({ kg: sql<string | null>`sum(${schema.tripItem.weightKg})` }).from(schema.tripItem).where(eq(schema.tripItem.tripId, tripId));
  return {
    origin: pickups[0]?.name ?? null,
    destination: deliveries.at(-1)?.name ?? null,
    deliveries: Math.max(1, deliveries.length),
    weightKg: w?.kg != null ? Number(w.kg) : null,
  };
}

export function freightDetail(r: Extract<QuoteResult, { quote: FreightQuote }>) {
  return {
    cardId: r.lane.cardId,
    cardName: r.lane.cardName,
    laneId: r.lane.id,
    lane: `${r.lane.origin} to ${r.lane.destination}${r.lane.vehicleType ? `, ${r.lane.vehicleType}` : ''}`,
    basis: r.lane.basis,
    rate: r.lane.rate,
    lines: r.quote.lines,
    amount: r.quote.amount,
  };
}
