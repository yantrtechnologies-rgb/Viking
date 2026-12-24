import { and, desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  QUOTATION_STATUSES,
  overCredit,
  quotationConvertSchema,
  quotationDeclineSchema,
  quotationExpired,
  quotationMoveSchema,
  quotationSchema,
  quotationUpdateSchema,
} from '@viking/domain';
import type { AppEnv } from '../context.js';
import { customerCredit } from '../credit.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { todayIst } from '../ledger.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { freightDetail, quoteFreight } from '../pricing.js';

/** Quotations: price a job for a customer, track the answer, and turn an accepted one into a trip. */
export const quotationRoutes = new Hono<AppEnv>();

const noVendors = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});
quotationRoutes.use('/quotations', noVendors);
quotationRoutes.use('/quotations/*', noVendors);
quotationRoutes.use('/customers/:id/credit', noVendors);

type Quotation = typeof schema.quotation.$inferSelect;
const view = (q: Quotation, extra: { customerName?: string | null; tripNo?: string | null } = {}) => ({ ...q, ...extra, expired: quotationExpired(q, todayIst()) });

async function nextNo(tx: Tx, tenantId: string, prefix: 'QTN' | 'TRP'): Promise<string> {
  const now = new Date();
  const yymm = `${String(now.getUTCFullYear()).slice(2)}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  // Trips and quotations each count from 1 every month; the trip counter is the same one trips use.
  const period = prefix === 'TRP' ? yymm : `Q${yymm}`;
  const [row] = await tx
    .insert(schema.tripCounter)
    .values({ tenantId, period, lastValue: 1 })
    .onConflictDoUpdate({ target: [schema.tripCounter.tenantId, schema.tripCounter.period], set: { lastValue: sql`${schema.tripCounter.lastValue} + 1` } })
    .returning({ n: schema.tripCounter.lastValue });
  return `${prefix}-${yymm}-${String(row!.n).padStart(4, '0')}`;
}

async function lock(tx: Tx, id: string, version: number) {
  const [found] = await tx.select().from(schema.quotation).where(eq(schema.quotation.id, id)).for('update');
  const q = assertFound(found, 'Quotation');
  if (q.version !== version) throw new AppError('CONFLICT', 'Someone else changed this quotation. Reload and try again.');
  return q;
}
const bump = { updatedAt: new Date(), version: sql`${schema.quotation.version} + 1` };
const stale = (q: Quotation) => {
  if (quotationExpired(q, todayIst())) throw new AppError('CONFLICT', `This quotation was valid until ${q.validUntil}. Extend the date first.`);
};

// ------------------------------------------------------------------ credit
quotationRoutes.get('/customers/:id/credit', requirePermission('quote:read'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  return c.json(await withScope(c.get('deps').db, scopeOf(p), (tx) => customerCredit(tx, id)));
});

// ------------------------------------------------------------------ list and read
quotationRoutes.get('/quotations', requirePermission('quote:read'), async (c) => {
  const p = c.get('principal');
  const status = c.req.query('status');
  if (status && !(QUOTATION_STATUSES as readonly string[]).includes(status)) throw new AppError('VALIDATION', 'Unknown status');
  const rows = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx
      .select({ q: schema.quotation, customerName: schema.customer.name, tripNo: schema.trip.tripNo })
      .from(schema.quotation)
      .innerJoin(schema.customer, and(eq(schema.customer.id, schema.quotation.customerId), eq(schema.customer.tenantId, schema.quotation.tenantId)))
      .leftJoin(schema.trip, and(eq(schema.trip.id, schema.quotation.tripId), eq(schema.trip.tenantId, schema.quotation.tenantId)))
      .where(status ? eq(schema.quotation.status, status) : undefined)
      .orderBy(desc(schema.quotation.createdAt))
      .limit(1000),
  );
  return c.json({ items: rows.map((r) => view(r.q, { customerName: r.customerName, tripNo: r.tripNo })) });
});

quotationRoutes.get('/quotations/:id', requirePermission('quote:read'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [found] = await tx.select().from(schema.quotation).where(eq(schema.quotation.id, id));
    const q = assertFound(found, 'Quotation');
    const credit = await customerCredit(tx, q.customerId);
    const [trip] = q.tripId ? await tx.select({ tripNo: schema.trip.tripNo }).from(schema.trip).where(eq(schema.trip.id, q.tripId)) : [];
    return { ...view(q, { customerName: credit.customerName, tripNo: trip?.tripNo ?? null }), credit, overCredit: overCredit(credit, q.status === 'CONVERTED' ? 0 : q.amount) };
  });
  return c.json(out);
});

// ------------------------------------------------------------------ write
quotationRoutes.post('/quotations', requirePermission('quote:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, quotationSchema);
  if (input.validUntil < todayIst()) throw new AppError('VALIDATION', 'The last day it is valid cannot be in the past', [{ path: 'validUntil', message: 'In the past' }]);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [cust] = await tx.select({ status: schema.customer.status }).from(schema.customer).where(eq(schema.customer.id, input.customerId));
    if (assertFound(cust, 'Customer').status !== 'ACTIVE') throw new AppError('VALIDATION', 'This customer is inactive');
    let priced: { amount: number; rateLaneId: string | null; freightSource: string; freightDetail: unknown } = { amount: input.amount ?? 0, rateLaneId: null, freightSource: 'MANUAL', freightDetail: null };
    if (input.amount === undefined) {
      const r = await quoteFreight(tx, { customerId: input.customerId, origin: input.origin, destination: input.destination, vehicleType: input.vehicleType, weightKg: input.weightKg, deliveries: 1, date: todayIst() });
      if (!r.found) throw new AppError('VALIDATION', `${r.reason}. Enter the price yourself.`, [{ path: 'amount', message: 'No rate found; enter the price' }]);
      if (!('quote' in r)) throw new AppError('VALIDATION', `The rate card needs ${r.missing} to work out the price. Add it, or enter the price yourself.`, [{ path: 'amount', message: `Needs ${r.missing}` }]);
      priced = { amount: r.quote.amount, rateLaneId: r.lane.id, freightSource: 'RATE_CARD', freightDetail: freightDetail(r) };
    }
    const { amount: _a, ...rest } = input;
    const [q] = await tx
      .insert(schema.quotation)
      .values({ tenantId, quoteNo: await nextNo(tx, tenantId, 'QTN'), ...rest, ...priced, freightDetail: priced.freightDetail as never, createdBy: p.userId })
      .returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'quotation.created', entity: 'quotation', entityId: q!.id, after: input });
    return view(q!);
  });
  return c.json(row, 201);
});

quotationRoutes.put('/quotations/:id', requirePermission('quote:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { version, ...input } = await parseBody(c, quotationUpdateSchema);
  if (input.validUntil < todayIst()) throw new AppError('VALIDATION', 'The last day it is valid cannot be in the past', [{ path: 'validUntil', message: 'In the past' }]);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await lock(tx, id, version);
    if (before.status !== 'DRAFT' && before.status !== 'SENT') throw new AppError('CONFLICT', `This quotation is ${before.status.toLowerCase()} and cannot be changed`);
    // A price typed by hand replaces the rate-card price and its working.
    const repriced = input.amount !== before.amount ? { rateLaneId: null, freightSource: 'MANUAL', freightDetail: null } : {};
    const [q] = await tx
      .update(schema.quotation)
      .set({ ...input, goodsSummary: input.goodsSummary ?? null, vehicleType: input.vehicleType ?? null, weightKg: input.weightKg ?? null, notes: input.notes ?? null, ...repriced, ...bump })
      .where(eq(schema.quotation.id, id))
      .returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'quotation.updated', entity: 'quotation', entityId: id, before: { amount: before.amount, validUntil: before.validUntil }, after: input });
    return view(q!);
  });
  return c.json(row);
});

function move(path: string, from: readonly string[], to: 'SENT' | 'ACCEPTED', stamp: 'sentAt' | 'acceptedAt') {
  quotationRoutes.post(`/quotations/:id/${path}`, requirePermission('quote:write'), async (c) => {
    const p = c.get('principal');
    const tenantId = tenantOf(p);
    const id = idParam(c);
    const { version } = await parseBody(c, quotationMoveSchema);
    const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
      const before = await lock(tx, id, version);
      if (!from.includes(before.status)) throw new AppError('CONFLICT', `This quotation is already ${before.status.toLowerCase()}`);
      stale(before);
      const [q] = await tx.update(schema.quotation).set({ status: to, [stamp]: new Date(), ...bump }).where(eq(schema.quotation.id, id)).returning();
      await writeAudit(tx, { tenantId, actorUserId: p.userId, action: `quotation.${to.toLowerCase()}`, entity: 'quotation', entityId: id });
      return view(q!);
    });
    return c.json(row);
  });
}
move('send', ['DRAFT'], 'SENT', 'sentAt');
move('accept', ['DRAFT', 'SENT'], 'ACCEPTED', 'acceptedAt');

quotationRoutes.post('/quotations/:id/decline', requirePermission('quote:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { version, reason } = await parseBody(c, quotationDeclineSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await lock(tx, id, version);
    if (!['DRAFT', 'SENT', 'ACCEPTED'].includes(before.status)) throw new AppError('CONFLICT', `This quotation is already ${before.status.toLowerCase()}`);
    const [q] = await tx.update(schema.quotation).set({ status: 'DECLINED', declineReason: reason, ...bump }).where(eq(schema.quotation.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'quotation.declined', entity: 'quotation', entityId: id, after: { reason } });
    return view(q!);
  });
  return c.json(row);
});

// An accepted quotation becomes a booked trip at the quoted price. Needs both permissions.
quotationRoutes.post('/quotations/:id/convert', requirePermission('quote:write'), requirePermission('trip:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { version, plannedStart } = await parseBody(c, quotationConvertSchema);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await lock(tx, id, version);
    if (before.status === 'CONVERTED') throw new AppError('CONFLICT', 'This quotation already has a trip');
    if (before.status !== 'ACCEPTED') throw new AppError('CONFLICT', 'Mark the quotation as accepted by the customer first');
    const [cust] = await tx.select({ status: schema.customer.status }).from(schema.customer).where(eq(schema.customer.id, before.customerId));
    if (cust?.status !== 'ACTIVE') throw new AppError('VALIDATION', 'This customer is inactive');
    const credit = await customerCredit(tx, before.customerId);
    const [trip] = await tx
      .insert(schema.trip)
      .values({
        tenantId,
        tripNo: await nextNo(tx, tenantId, 'TRP'),
        tripType: 'DELIVERY',
        customerId: before.customerId,
        goodsSummary: before.goodsSummary,
        freightAmount: before.amount,
        rateLaneId: before.rateLaneId,
        freightSource: before.freightSource,
        freightDetail: before.freightDetail as never,
        plannedStart: plannedStart ? new Date(plannedStart) : undefined,
        notes: [`From quotation ${before.quoteNo}`, before.notes].filter(Boolean).join('. '),
        createdBy: p.userId,
      })
      .returning();
    await tx.insert(schema.tripStop).values([
      { tenantId, tripId: trip!.id, seq: 1, kind: 'PICKUP', name: before.origin },
      { tenantId, tripId: trip!.id, seq: 2, kind: 'DELIVERY', name: before.destination },
    ]);
    await tx.insert(schema.tripStatusHistory).values({ tenantId, tripId: trip!.id, toStatus: 'BOOKED', actorUserId: p.userId, note: `From quotation ${before.quoteNo}` });
    const [q] = await tx.update(schema.quotation).set({ status: 'CONVERTED', tripId: trip!.id, ...bump }).where(eq(schema.quotation.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'quotation.converted', entity: 'quotation', entityId: id, after: { tripId: trip!.id, tripNo: trip!.tripNo } });
    return { quotation: view(q!, { tripNo: trip!.tripNo }), trip: { id: trip!.id, tripNo: trip!.tripNo }, overCredit: overCredit(credit, before.amount) };
  });
  return c.json(out, 201);
});
