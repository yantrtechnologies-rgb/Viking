import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  decisionSchema,
  EXPENSE_CATEGORIES,
  expenseSchema,
  fuelAnomalies,
  fuelEntrySchema,
  haversineKm,
} from '@viking/domain';
import type { AppEnv, Principal } from '../context.js';
import { assertFound, idParam, parseBody, onceOnly } from '../http.js';
import { scopeOf, tenantHas, tenantOf } from '../middleware.js';

/** What is kept on a fill or expense that counted at once, on a plan without approvals. */
const NO_APPROVAL_NOTE = 'Counted when recorded: the plan has no approval step';

export const fuelRoutes = new Hono<AppEnv>();

/** Rounds half away from zero (Math.round rounds -0.5 up to 0). */
const roundHalfAway = (x: number, dp: number) => (Math.sign(x) * Math.round(Math.abs(x) * 10 ** dp)) / 10 ** dp;

/** Calendar date in India for a moment in time (the period filters are Indian dates). */
const istDate = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);

const ACTIVE_TRIP = ['ASSIGNED', 'TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED'];

function need(p: Principal, perm: 'expense:write' | 'expense:approve' | 'expense:read') {
  if (!p.tenantId || !p.permissions.has(perm)) throw new AppError('FORBIDDEN', `Missing permission ${perm}`);
}

/**
 * Office staff (expense:read) record for any truck. Crew record only for the truck of a
 * trip they are on, so a driver cannot book costs against someone else's vehicle.
 */
async function checkRecorder(tx: Tx, p: Principal, vehicleId: string | undefined, tripId: string | undefined) {
  if (p.fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  if (vehicleId) {
    const [v] = await tx.select({ id: schema.vehicle.id }).from(schema.vehicle).where(eq(schema.vehicle.id, vehicleId));
    assertFound(v, 'Vehicle');
  }
  let trip: { id: string; vehicleId: string | null; ownerId: string | null } | undefined;
  if (tripId) {
    [trip] = await tx.select({ id: schema.trip.id, vehicleId: schema.trip.vehicleId, ownerId: schema.trip.ownerId }).from(schema.trip).where(eq(schema.trip.id, tripId));
    assertFound(trip, 'Trip');
    if (vehicleId && trip!.vehicleId !== vehicleId) throw new AppError('VALIDATION', 'That trip is not on this truck');
  }
  if (p.permissions.has('expense:read')) return trip;
  const mine = await tx
    .select({ tripId: schema.trip.id, vehicleId: schema.trip.vehicleId })
    .from(schema.tripCrew)
    .innerJoin(schema.trip, and(eq(schema.trip.id, schema.tripCrew.tripId), eq(schema.trip.tenantId, schema.tripCrew.tenantId)))
    .where(and(eq(schema.tripCrew.userId, p.userId!), inArray(schema.trip.status, ACTIVE_TRIP)));
  const ok = mine.some((m) => (!tripId || m.tripId === tripId) && (!vehicleId || m.vehicleId === vehicleId));
  if (!ok) throw new AppError('FORBIDDEN', 'You can only record costs for the truck on your current trip');
  return trip;
}

// ------------------------------------------------------------------ fuel
fuelRoutes.post('/fuel', async (c) => {
  const p = c.get('principal');
  need(p, 'expense:write');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, fuelEntrySchema);
  const deps = c.get('deps');
  const result = await onceOnly(() => withScope(deps.db, scopeOf(p), async (tx) => {
    const [dup] = await tx.select().from(schema.fuelEntry).where(eq(schema.fuelEntry.idempotencyKey, input.idempotencyKey));
    if (dup) return { entry: dup, replay: true };
    await checkRecorder(tx, p, input.vehicleId, input.tripId);
    const [v] = await tx.select().from(schema.vehicle).where(eq(schema.vehicle.id, input.vehicleId));
    const vehicle = assertFound(v, 'Vehicle');
    const previous = await tx
      .select()
      .from(schema.fuelEntry)
      .where(and(eq(schema.fuelEntry.vehicleId, input.vehicleId), sql`${schema.fuelEntry.status} <> 'REJECTED'`))
      .orderBy(desc(schema.fuelEntry.filledAt))
      .limit(20);

    // Where was the truck when it was filled? Compare with the fill location, if both are known.
    let distanceFromTruckKm: number | null = null;
    if (input.lat !== undefined && input.lng !== undefined && deps.tracking) {
      const at = Date.parse(input.filledAt);
      const near = await deps.tracking
        .trail(tenantId, input.vehicleId, new Date(at - 10 * 60_000).toISOString(), new Date(at + 10 * 60_000).toISOString())
        .catch(() => []);
      const closest = near.sort((a, b) => Math.abs(Date.parse(a.ts) - at) - Math.abs(Date.parse(b.ts) - at))[0];
      if (closest) distanceFromTruckKm = haversineKm({ lat: input.lat, lng: input.lng }, closest);
    }

    // Approvals and unusual-fill flags are part of a plan; without them a fill counts as soon as it is recorded.
    const controlled = await tenantHas(tx, tenantId, 'EXPENSE_CONTROL');
    const anomalies = !controlled ? [] : fuelAnomalies(input, {
      tankLitres: vehicle.fuelTankLitres,
      expectedKmpl: vehicle.expectedKmpl,
      previous: previous.map((x) => ({
        filledAt: x.filledAt.toISOString(),
        litres: x.litres,
        amount: x.amount,
        odometerKm: x.odometerKm,
        receiptNo: x.receiptNo,
        fullTank: x.fullTank,
        pricePerLitre: x.pricePerLitre,
      })),
      distanceFromTruckKm,
    });
    const [driver] = input.tripId
      ? await tx.select({ userId: schema.tripCrew.userId }).from(schema.tripCrew).where(and(eq(schema.tripCrew.tripId, input.tripId), eq(schema.tripCrew.crewRole, 'DRIVER')))
      : [];
    const [e] = await tx
      .insert(schema.fuelEntry)
      .values({
        tenantId,
        ...input,
        filledAt: new Date(input.filledAt),
        ownerId: vehicle.ownerId,
        driverUserId: driver?.userId ?? null,
        anomalies: anomalies as never,
        recordedBy: p.userId,
        ...(controlled ? {} : { status: 'APPROVED', decidedAt: new Date(), decisionNote: NO_APPROVAL_NOTE }),
      })
      .returning();
    const entry = assertFound(e, 'Fuel entry');
    // As on approval: the reading moves the truck's odometer forward, never back.
    if (!controlled && entry.odometerKm !== null) {
      await tx
        .update(schema.vehicle)
        .set({ odometerKm: sql`greatest(${schema.vehicle.odometerKm}, ${entry.odometerKm})`, updatedAt: new Date() })
        .where(eq(schema.vehicle.id, entry.vehicleId));
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'fuel.recorded', entity: 'fuel_entry', entityId: entry.id, after: { ...input, anomalies } });
    return { entry, replay: false };
  }));
  return c.json(result.entry, result.replay ? 200 : 201);
});

fuelRoutes.get('/fuel', async (c) => {
  const p = c.get('principal');
  if (!p.permissions.has('expense:read') && !p.permissions.has('expense:write')) throw new AppError('FORBIDDEN', 'Missing permission expense:read');
  const status = z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional().catch(undefined).parse(c.req.query('status'));
  const vehicleId = z.uuid().optional().catch(undefined).parse(c.req.query('vehicleId'));
  const items = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx
      .select({ entry: schema.fuelEntry, registrationNo: schema.vehicle.registrationNo, tripNo: schema.trip.tripNo })
      .from(schema.fuelEntry)
      .innerJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.fuelEntry.vehicleId), eq(schema.vehicle.tenantId, schema.fuelEntry.tenantId)))
      .leftJoin(schema.trip, and(eq(schema.trip.id, schema.fuelEntry.tripId), eq(schema.trip.tenantId, schema.fuelEntry.tenantId)))
      .where(
        and(
          status ? eq(schema.fuelEntry.status, status) : undefined,
          vehicleId ? eq(schema.fuelEntry.vehicleId, vehicleId) : undefined,
          // Crew without expense:read see only what they recorded.
          p.permissions.has('expense:read') ? undefined : eq(schema.fuelEntry.recordedBy, p.userId!),
        ),
      )
      .orderBy(desc(schema.fuelEntry.filledAt))
      .limit(300),
  );
  return c.json({ items: items.map((r) => ({ ...r.entry, registrationNo: r.registrationNo, tripNo: r.tripNo })) });
});

/** Mileage and cost per vehicle over a period, from approved full-tank fills (full-to-full method). */
fuelRoutes.get('/fuel/summary', async (c) => {
  const p = c.get('principal');
  need(p, 'expense:read');
  const q = z
    .object({ from: z.iso.date(), to: z.iso.date() })
    .safeParse({ from: c.req.query('from') ?? istDate(Date.now() - 30 * 86_400_000), to: c.req.query('to') ?? istDate(Date.now()) });
  if (!q.success) throw new AppError('VALIDATION', 'from and to must be dates');
  const from = new Date(`${q.data.from}T00:00:00+05:30`);
  const to = new Date(`${q.data.to}T23:59:59+05:30`);
  const rows = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const fills = await tx
      .select()
      .from(schema.fuelEntry)
      .where(and(eq(schema.fuelEntry.status, 'APPROVED'), gte(schema.fuelEntry.filledAt, from), lte(schema.fuelEntry.filledAt, to)))
      .orderBy(schema.fuelEntry.filledAt);
    const vehicles = await tx.select({ id: schema.vehicle.id, registrationNo: schema.vehicle.registrationNo, expectedKmpl: schema.vehicle.expectedKmpl }).from(schema.vehicle);
    return vehicles
      .map((v) => {
        const mine = fills.filter((f) => f.vehicleId === v.id);
        const litres = mine.reduce((s, f) => s + f.litres, 0);
        const amount = mine.reduce((s, f) => s + f.amount, 0);
        const odo = mine.filter((f) => f.odometerKm !== null && f.fullTank);
        const km = odo.length >= 2 ? odo[odo.length - 1]!.odometerKm! - odo[0]!.odometerKm! : null;
        const litresAfterFirst = odo.length >= 2 ? odo.slice(1).reduce((s, f) => s + f.litres, 0) : null;
        const kmpl = km && litresAfterFirst ? Math.round((km / litresAfterFirst) * 100) / 100 : null;
        return {
          vehicleId: v.id,
          registrationNo: v.registrationNo,
          fills: mine.length,
          litres: Math.round(litres * 100) / 100,
          amount: Math.round(amount * 100) / 100,
          km,
          kmpl,
          expectedKmpl: v.expectedKmpl,
          costPerKm: km ? Math.round((amount / km) * 100) / 100 : null,
          variancePct: kmpl && v.expectedKmpl ? roundHalfAway(((kmpl - v.expectedKmpl) / v.expectedKmpl) * 100, 1) : null,
        };
      })
      .filter((r) => r.fills > 0);
  });
  return c.json({ from: q.data.from, to: q.data.to, items: rows });
});

async function decide(
  tx: Tx,
  p: Principal,
  table: typeof schema.fuelEntry | typeof schema.expense,
  id: string,
  input: z.infer<typeof decisionSchema>,
) {
  const [row] = await tx.select().from(table).where(eq(table.id, id)).for('update');
  const current = assertFound(row, 'Entry');
  if (current.recordedBy === p.userId) throw new AppError('FORBIDDEN', 'You cannot approve what you recorded yourself');
  if (current.status !== 'PENDING') throw new AppError('CONFLICT', 'This has already been decided');
  if (current.version !== input.version) throw new AppError('CONFLICT', 'This entry was changed by someone else; reload and try again');
  const [updated] = await tx
    .update(table)
    .set({ status: input.decision, decidedBy: p.userId, decidedAt: new Date(), decisionNote: input.note, version: current.version + 1 })
    .where(eq(table.id, id))
    .returning();
  return { current, updated: updated! };
}

fuelRoutes.post('/fuel/:id/decision', async (c) => {
  const p = c.get('principal');
  need(p, 'expense:approve');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, decisionSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const { current, updated } = await decide(tx, p, schema.fuelEntry, id, input);
    const fill = current as typeof schema.fuelEntry.$inferSelect;
    // An approved odometer reading moves the truck's odometer forward, never back.
    if (input.decision === 'APPROVED' && fill.odometerKm !== null) {
      await tx
        .update(schema.vehicle)
        .set({ odometerKm: sql`greatest(${schema.vehicle.odometerKm}, ${fill.odometerKm})`, updatedAt: new Date() })
        .where(eq(schema.vehicle.id, fill.vehicleId));
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: `fuel.${input.decision.toLowerCase()}`, entity: 'fuel_entry', entityId: id, after: { note: input.note ?? null } });
    return updated;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ expenses
fuelRoutes.post('/expenses', async (c) => {
  const p = c.get('principal');
  need(p, 'expense:write');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, expenseSchema);
  const result = await onceOnly(() => withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [dup] = await tx.select().from(schema.expense).where(eq(schema.expense.idempotencyKey, input.idempotencyKey));
    if (dup) return { entry: dup, replay: true };
    const trip = await checkRecorder(tx, p, input.vehicleId, input.tripId);
    let ownerId = trip?.ownerId ?? null;
    if (!ownerId && input.vehicleId) {
      const [v] = await tx.select({ ownerId: schema.vehicle.ownerId }).from(schema.vehicle).where(eq(schema.vehicle.id, input.vehicleId));
      ownerId = v?.ownerId ?? null;
    }
    const [e] = await tx
      .insert(schema.expense)
      .values({
        tenantId,
        ...input,
        vehicleId: input.vehicleId ?? trip?.vehicleId ?? null,
        ownerId,
        incurredAt: new Date(input.incurredAt),
        recordedBy: p.userId,
        // Without the approval step in the plan, an expense counts as soon as it is recorded.
        ...((await tenantHas(tx, tenantId, 'EXPENSE_CONTROL')) ? {} : { status: 'APPROVED', decidedAt: new Date(), decisionNote: NO_APPROVAL_NOTE }),
      })
      .returning();
    const entry = assertFound(e, 'Expense');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'expense.recorded', entity: 'expense', entityId: entry.id, after: input });
    return { entry, replay: false };
  }));
  return c.json(result.entry, result.replay ? 200 : 201);
});

fuelRoutes.get('/expenses', async (c) => {
  const p = c.get('principal');
  if (!p.permissions.has('expense:read') && !p.permissions.has('expense:write')) throw new AppError('FORBIDDEN', 'Missing permission expense:read');
  const status = z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional().catch(undefined).parse(c.req.query('status'));
  const tripId = z.uuid().optional().catch(undefined).parse(c.req.query('tripId'));
  const items = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx
      .select({ entry: schema.expense, tripNo: schema.trip.tripNo, registrationNo: schema.vehicle.registrationNo })
      .from(schema.expense)
      .leftJoin(schema.trip, and(eq(schema.trip.id, schema.expense.tripId), eq(schema.trip.tenantId, schema.expense.tenantId)))
      .leftJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.expense.vehicleId), eq(schema.vehicle.tenantId, schema.expense.tenantId)))
      .where(
        and(
          status ? eq(schema.expense.status, status) : undefined,
          tripId ? eq(schema.expense.tripId, tripId) : undefined,
          p.permissions.has('expense:read') ? undefined : eq(schema.expense.recordedBy, p.userId!),
        ),
      )
      .orderBy(desc(schema.expense.incurredAt))
      .limit(300),
  );
  return c.json({ items: items.map((r) => ({ ...r.entry, tripNo: r.tripNo, registrationNo: r.registrationNo })) });
});

fuelRoutes.post('/expenses/:id/decision', async (c) => {
  const p = c.get('principal');
  need(p, 'expense:approve');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, decisionSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const { updated } = await decide(tx, p, schema.expense, id, input);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: `expense.${input.decision.toLowerCase()}`, entity: 'expense', entityId: id, after: { note: input.note ?? null } });
    return updated;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ trip profitability
/** Freight against approved fuel and expenses for one trip (spec: trip-level profitability). */
fuelRoutes.get('/trips/:id/costs', async (c) => {
  const p = c.get('principal');
  need(p, 'expense:read');
  if (p.fleetOwnerId) throw new AppError('FORBIDDEN', 'Trip margins are not shared with fleet owners');
  const tripId = idParam(c);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, tripId));
    const trip = assertFound(t, 'Trip');
    const fuel = await tx.select().from(schema.fuelEntry).where(eq(schema.fuelEntry.tripId, tripId));
    const exp = await tx.select().from(schema.expense).where(eq(schema.expense.tripId, tripId));
    const approved = <T extends { status: string; amount: number }>(xs: T[]) => xs.filter((x) => x.status === 'APPROVED');
    const fuelCost = approved(fuel).reduce((s, f) => s + f.amount, 0);
    const byCategory = Object.fromEntries(
      EXPENSE_CATEGORIES.map((k) => [k, approved(exp).filter((e) => e.category === k).reduce((s, e) => s + e.amount, 0)]).filter(([, v]) => (v as number) > 0),
    );
    const otherCost = approved(exp).reduce((s, e) => s + e.amount, 0);
    const recoverable = approved(exp).filter((e) => e.recoverable).reduce((s, e) => s + e.amount, 0);
    const freight = trip.freightAmount ?? 0;
    const totalCost = Math.round((fuelCost + otherCost) * 100) / 100;
    return {
      freight,
      fuelCost: Math.round(fuelCost * 100) / 100,
      expenses: byCategory,
      totalCost,
      recoverable: Math.round(recoverable * 100) / 100,
      profit: Math.round((freight + recoverable - totalCost) * 100) / 100,
      pending: { fuel: fuel.filter((f) => f.status === 'PENDING').length, expenses: exp.filter((e) => e.status === 'PENDING').length },
    };
  });
  return c.json(result);
});
