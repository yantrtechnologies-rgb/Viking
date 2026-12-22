import { and, asc, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import { AppError, laneKey, placeKey, rateCardSchema, rateCardUpdateSchema, rateLaneSchema, rateQuoteSchema } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { todayIst } from '../ledger.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { freightDetail, quoteFreight, tripPricingFacts } from '../pricing.js';

export const rateRoutes = new Hono<AppEnv>();

const UNIQUE = '23505';
const isUnique = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === UNIQUE || err?.cause?.code === UNIQUE;
};
const laneValues = (l: z.infer<typeof rateLaneSchema>) => ({
  origin: l.origin,
  destination: l.destination,
  originKey: placeKey(l.origin),
  destinationKey: placeKey(l.destination),
  vehicleType: l.vehicleType ?? null,
  basis: l.basis,
  rate: l.rate,
  minCharge: l.minCharge ?? null,
  distanceKm: l.distanceKm ?? null,
  extraStopCharge: l.extraStopCharge ?? null,
});
const duplicateLane = () => new AppError('CONFLICT', 'This card already has a rate for that lane and truck type');

// ------------------------------------------------------------------ cards
rateRoutes.get('/rate-cards', requirePermission('rate:read'), async (c) => {
  const p = c.get('principal');
  const customerId = z.uuid().optional().catch(undefined).parse(c.req.query('customerId'));
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const cards = await tx
      .select({ card: schema.rateCard, customerName: schema.customer.name })
      .from(schema.rateCard)
      .leftJoin(schema.customer, and(eq(schema.customer.id, schema.rateCard.customerId), eq(schema.customer.tenantId, schema.rateCard.tenantId)))
      .where(customerId ? eq(schema.rateCard.customerId, customerId) : undefined)
      .orderBy(asc(schema.rateCard.status), desc(schema.rateCard.validFrom));
    const lanes = await tx.select({ cardId: schema.rateLane.rateCardId }).from(schema.rateLane);
    return cards.map((r) => ({ ...r.card, customerName: r.customerName, laneCount: lanes.filter((l) => l.cardId === r.card.id).length }));
  });
  return c.json({ items });
});

rateRoutes.post('/rate-cards', requirePermission('rate:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, rateCardSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    if (input.customerId) {
      const [cust] = await tx.select({ id: schema.customer.id }).from(schema.customer).where(eq(schema.customer.id, input.customerId));
      assertFound(cust, 'Customer');
    }
    const [card] = await tx.insert(schema.rateCard).values({ tenantId, ...input, createdBy: p.userId }).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'rate_card.created', entity: 'rate_card', entityId: card!.id, after: input });
    return card!;
  });
  return c.json(row, 201);
});

rateRoutes.get('/rate-cards/:id', requirePermission('rate:read'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [card] = await tx.select().from(schema.rateCard).where(eq(schema.rateCard.id, id));
    assertFound(card, 'Rate card');
    const [cust] = card!.customerId ? await tx.select({ name: schema.customer.name }).from(schema.customer).where(eq(schema.customer.id, card!.customerId)) : [];
    const lanes = await tx.select().from(schema.rateLane).where(eq(schema.rateLane.rateCardId, id)).orderBy(asc(schema.rateLane.originKey), asc(schema.rateLane.destinationKey), asc(schema.rateLane.vehicleType));
    return { ...card!, customerName: cust?.name ?? null, lanes };
  });
  return c.json(row);
});

rateRoutes.patch('/rate-cards/:id', requirePermission('rate:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, rateCardUpdateSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [card] = await tx.select().from(schema.rateCard).where(eq(schema.rateCard.id, id)).for('update');
    assertFound(card, 'Rate card');
    if (card!.version !== input.version) throw new AppError('CONFLICT', 'This rate card was changed by someone else; reload and try again');
    const { version, ...changes } = input;
    const validFrom = changes.validFrom ?? card!.validFrom;
    const validTo = changes.validTo === undefined ? card!.validTo : changes.validTo;
    if (validTo && validTo < validFrom) throw new AppError('VALIDATION', 'The card ends before it starts');
    const [saved] = await tx.update(schema.rateCard).set({ ...changes, updatedAt: new Date(), version: version + 1 }).where(eq(schema.rateCard.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'rate_card.updated', entity: 'rate_card', entityId: id, before: card, after: changes });
    return saved!;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ lanes
async function touchCard(tx: Tx, cardId: string) {
  await tx.update(schema.rateCard).set({ updatedAt: new Date() }).where(eq(schema.rateCard.id, cardId));
}

rateRoutes.post('/rate-cards/:id/lanes', requirePermission('rate:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const cardId = idParam(c);
  const input = await parseBody(c, z.object({ lanes: z.array(rateLaneSchema).min(1).max(500) }));
  try {
    const rows = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
      const [card] = await tx.select().from(schema.rateCard).where(eq(schema.rateCard.id, cardId)).for('update');
      assertFound(card, 'Rate card');
      const saved = await tx.insert(schema.rateLane).values(input.lanes.map((l) => ({ tenantId, rateCardId: cardId, ...laneValues(l) }))).returning();
      await touchCard(tx, cardId);
      await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'rate_lane.added', entity: 'rate_card', entityId: cardId, after: input.lanes });
      return saved;
    });
    return c.json({ items: rows }, 201);
  } catch (e) {
    if (isUnique(e)) throw duplicateLane();
    throw e;
  }
});

/** Many lanes at once, from a spreadsheet: new lanes are added, lanes already on the card get the new price. */
rateRoutes.post('/rate-cards/:id/lanes/import', requirePermission('rate:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const cardId = idParam(c);
  const input = await parseBody(c, z.object({ lanes: z.array(rateLaneSchema).min(1).max(500) }));
  const keys = input.lanes.map((l) => laneKey(l));
  if (new Set(keys).size !== keys.length) throw new AppError('VALIDATION', 'The same lane and truck type appears twice');
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [card] = await tx.select().from(schema.rateCard).where(eq(schema.rateCard.id, cardId)).for('update');
    assertFound(card, 'Rate card');
    const existing = await tx.select().from(schema.rateLane).where(eq(schema.rateLane.rateCardId, cardId));
    const byKey = new Map(existing.map((l) => [laneKey({ origin: l.origin, destination: l.destination, vehicleType: l.vehicleType }), l]));
    const fresh = input.lanes.filter((l) => !byKey.has(laneKey(l)));
    const changes = input.lanes.filter((l) => byKey.has(laneKey(l)));
    if (fresh.length) await tx.insert(schema.rateLane).values(fresh.map((l) => ({ tenantId, rateCardId: cardId, ...laneValues(l) })));
    for (const l of changes) {
      await tx.update(schema.rateLane).set({ ...laneValues(l), updatedAt: new Date() }).where(eq(schema.rateLane.id, byKey.get(laneKey(l))!.id));
    }
    await touchCard(tx, cardId);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'rate_lane.imported', entity: 'rate_card', entityId: cardId, after: { added: fresh.length, updated: changes.length, lanes: input.lanes } });
    return { added: fresh.length, updated: changes.length };
  });
  return c.json(result, 201);
});

rateRoutes.put('/rate-lanes/:id', requirePermission('rate:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, rateLaneSchema);
  try {
    const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
      const [lane] = await tx.select().from(schema.rateLane).where(eq(schema.rateLane.id, id)).for('update');
      assertFound(lane, 'Rate');
      const [saved] = await tx.update(schema.rateLane).set({ ...laneValues(input), updatedAt: new Date() }).where(eq(schema.rateLane.id, id)).returning();
      await touchCard(tx, lane!.rateCardId);
      await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'rate_lane.changed', entity: 'rate_card', entityId: lane!.rateCardId, before: lane, after: input });
      return saved!;
    });
    return c.json(row);
  } catch (e) {
    if (isUnique(e)) throw duplicateLane();
    throw e;
  }
});

rateRoutes.delete('/rate-lanes/:id', requirePermission('rate:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [lane] = await tx.select().from(schema.rateLane).where(eq(schema.rateLane.id, id));
    assertFound(lane, 'Rate');
    await tx.delete(schema.rateLane).where(eq(schema.rateLane.id, id));
    await touchCard(tx, lane!.rateCardId);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'rate_lane.removed', entity: 'rate_card', entityId: lane!.rateCardId, before: lane });
  });
  return c.body(null, 204);
});

// ------------------------------------------------------------------ pricing
rateRoutes.post('/rates/quote', requirePermission('trip:write'), async (c) => {
  const p = c.get('principal');
  const input = await parseBody(c, rateQuoteSchema);
  const result = await withScope(c.get('deps').db, scopeOf(p), (tx) => quoteFreight(tx, { ...input, date: input.date ?? todayIst() }));
  return c.json(result);
});

const PRICEABLE = ['BOOKED', 'ASSIGNED', 'TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED', 'POD_VERIFIED'];

/** Re-prices a trip from the rate cards with what is now known: its truck type and goods weight. */
rateRoutes.post('/trips/:id/price', requirePermission('trip:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, z.object({ version: z.number().int().positive() }));
  if (p.fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [trip] = await tx.select().from(schema.trip).where(eq(schema.trip.id, id)).for('update');
    assertFound(trip, 'Trip');
    if (trip!.version !== input.version) throw new AppError('CONFLICT', 'This trip was changed by someone else; reload and try again');
    if (!PRICEABLE.includes(trip!.status)) throw new AppError('CONFLICT', trip!.status === 'CANCELLED' ? 'This trip is cancelled' : 'The freight of an invoiced trip cannot change');
    if (!trip!.customerId) throw new AppError('VALIDATION', 'Only a trip for a customer is priced from a rate card');
    const live = await tx
      .select({ id: schema.invoiceTrip.invoiceId })
      .from(schema.invoiceTrip)
      .where(and(eq(schema.invoiceTrip.tripId, id), eq(schema.invoiceTrip.active, true)))
      .limit(1);
    if (live.length) throw new AppError('CONFLICT', 'This trip is on a draft invoice; remove it from the invoice first');
    const facts = await tripPricingFacts(tx, id);
    if (!facts.origin || !facts.destination) throw new AppError('VALIDATION', 'The trip needs a pickup and a delivery stop');
    const [veh] = trip!.vehicleId ? await tx.select({ vehicleType: schema.vehicle.vehicleType }).from(schema.vehicle).where(eq(schema.vehicle.id, trip!.vehicleId)) : [];
    const date = (trip!.plannedStart ?? trip!.createdAt).toISOString().slice(0, 10);
    const r = await quoteFreight(tx, { customerId: trip!.customerId, origin: facts.origin, destination: facts.destination, vehicleType: veh?.vehicleType ?? null, weightKg: facts.weightKg, deliveries: facts.deliveries, date });
    if (!r.found) throw new AppError('VALIDATION', r.reason);
    if ('missing' in r) throw new AppError('VALIDATION', `The rate on ${r.lane.cardName} needs ${r.missing}; record the goods with their weight first`);
    const detail = freightDetail(r);
    const [saved] = await tx
      .update(schema.trip)
      .set({ freightAmount: r.quote.amount, rateLaneId: r.lane.id, freightSource: 'RATE_CARD', freightDetail: detail as never, version: trip!.version + 1, updatedAt: new Date() })
      .where(eq(schema.trip.id, id))
      .returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'trip.priced', entity: 'trip', entityId: id, before: { freightAmount: trip!.freightAmount }, after: detail });
    return saved!;
  });
  return c.json(row);
});

