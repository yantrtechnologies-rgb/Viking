import { and, asc, desc, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm';
import { schema, type Tx } from '@viking/db';
import { computeDetention, type DetentionResult, type DetentionTerms } from '@viking/domain';

type TripRow = typeof schema.trip.$inferSelect;

const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/**
 * The detention terms for a trip: those of the rate card the trip was priced from, or else
 * the customer's own card that applies on the trip's date, or else the standard card.
 */
export async function detentionTerms(tx: Tx, trip: TripRow): Promise<DetentionTerms | null> {
  const card = (c: typeof schema.rateCard.$inferSelect | undefined) =>
    c && c.detentionFreeHours != null && c.detentionPerDay != null ? { freeHours: c.detentionFreeHours, perDay: Number(c.detentionPerDay), cardName: c.name } : null;
  if (trip.rateLaneId) {
    const [row] = await tx
      .select({ card: schema.rateCard })
      .from(schema.rateLane)
      .innerJoin(schema.rateCard, and(eq(schema.rateCard.id, schema.rateLane.rateCardId), eq(schema.rateCard.tenantId, schema.rateLane.tenantId)))
      .where(eq(schema.rateLane.id, trip.rateLaneId));
    if (row) return card(row.card);
  }
  const date = istDate(trip.createdAt);
  const cards = await tx
    .select()
    .from(schema.rateCard)
    .where(
      and(
        eq(schema.rateCard.status, 'ACTIVE'),
        lte(schema.rateCard.validFrom, date),
        or(isNull(schema.rateCard.validTo), gte(schema.rateCard.validTo, date)),
        trip.customerId ? or(isNull(schema.rateCard.customerId), eq(schema.rateCard.customerId, trip.customerId)) : isNull(schema.rateCard.customerId),
      ),
    )
    .orderBy(desc(schema.rateCard.validFrom));
  const own = cards.find((c) => c.customerId !== null);
  return card(own ?? cards.find((c) => c.customerId === null));
}

export interface TripDetention extends DetentionResult {
  waived: { at: Date; reason: string } | null;
  /** What goes on the invoice: nothing once waived. */
  billable: number;
}

const summarise = (trip: TripRow, result: DetentionResult): TripDetention => {
  const waived = trip.detentionWaivedAt ? { at: trip.detentionWaivedAt, reason: trip.detentionWaiveReason ?? '' } : null;
  return { ...result, waived, billable: waived ? 0 : result.amount };
};

export async function tripDetention(tx: Tx, trip: TripRow): Promise<TripDetention> {
  return (await detentionOf(tx, [trip])).get(trip.id)!;
}

/** Detention for several trips, with one read of their stage history. */
export async function detentionOf(tx: Tx, trips: TripRow[]): Promise<Map<string, TripDetention>> {
  const out = new Map<string, TripDetention>();
  if (!trips.length) return out;
  const history = await tx
    .select({ tripId: schema.tripStatusHistory.tripId, toStatus: schema.tripStatusHistory.toStatus, at: schema.tripStatusHistory.createdAt })
    .from(schema.tripStatusHistory)
    .where(inArray(schema.tripStatusHistory.tripId, trips.map((t) => t.id)))
    .orderBy(asc(schema.tripStatusHistory.id));
  const terms = new Map<string, Promise<DetentionTerms | null>>();
  for (const t of trips) {
    const key = t.rateLaneId ? `lane:${t.rateLaneId}` : `cust:${t.customerId}:${istDate(t.createdAt)}`;
    if (!terms.has(key)) terms.set(key, detentionTerms(tx, t));
    const mine = history.filter((h) => h.tripId === t.id);
    out.set(t.id, summarise(t, computeDetention(mine, await terms.get(key)!)));
  }
  return out;
}

/** Detention for several trips at once (invoice preparation). */
export async function tripsDetention(tx: Tx, tripIds: string[]): Promise<Map<string, TripDetention>> {
  if (!tripIds.length) return new Map();
  return detentionOf(tx, await tx.select().from(schema.trip).where(inArray(schema.trip.id, tripIds)));
}
