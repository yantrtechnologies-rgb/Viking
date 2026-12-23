import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  TYRE_STATUSES,
  compareWear,
  tyreFitSchema,
  tyreInspectSchema,
  tyreLife,
  tyrePositionLabel,
  tyreRemoveSchema,
  tyreRetreadDoneSchema,
  tyreSchema,
  tyreScrapSchema,
  tyreSendForRetreadSchema,
  type TyreEventKind,
} from '@viking/domain';
import type { AppEnv, Principal } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { todayIst } from '../ledger.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

/** Tyres by serial number: stock, fitting and removal, tread checks, retreads and cost per km. */
export const tyreRoutes = new Hono<AppEnv>();

// Tyres are the operating company's own stock; leased trucks' owners do not see them.
const noVendors = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});
tyreRoutes.use('/tyres', noVendors);
tyreRoutes.use('/tyres/*', noVendors);

type Tyre = typeof schema.tyre.$inferSelect;
const round2 = (n: number) => Math.round(n * 100) / 100;

const view = (t: Tyre, v: { registrationNo: string; odometerKm: number } | null) => ({
  ...t,
  registrationNo: v?.registrationNo ?? null,
  positionLabel: t.position ? tyrePositionLabel(t.position) : null,
  ...tyreLife(t, v?.odometerKm ?? null),
});

function notInFuture(on: string) {
  if (on > todayIst()) throw new AppError('VALIDATION', 'The date cannot be in the future', [{ path: 'on', message: 'Cannot be in the future' }]);
}

async function lockTyre(tx: Tx, id: string) {
  const [t] = await tx.select().from(schema.tyre).where(eq(schema.tyre.id, id)).for('update');
  return assertFound(t, 'Tyre');
}
async function lockVehicle(tx: Tx, id: string) {
  const [v] = await tx.select().from(schema.vehicle).where(eq(schema.vehicle.id, id)).for('update');
  return assertFound(v, 'Vehicle');
}
async function vehicleOf(tx: Tx, t: Tyre) {
  if (!t.vehicleId) return null;
  const [v] = await tx.select({ registrationNo: schema.vehicle.registrationNo, odometerKm: schema.vehicle.odometerKm }).from(schema.vehicle).where(eq(schema.vehicle.id, t.vehicleId));
  return v ?? null;
}

interface EventInput {
  kind: TyreEventKind;
  on: string;
  vehicleId?: string | null;
  position?: string | null;
  odometerKm?: number | null;
  kmRun?: number | null;
  treadMm?: number | null;
  pressurePsi?: number | null;
  cost?: number | null;
  reason?: string | null;
  note?: string | null;
}
async function record(tx: Tx, p: Principal, tyre: Tyre, e: EventInput) {
  await tx.insert(schema.tyreEvent).values({ tenantId: tyre.tenantId, tyreId: tyre.id, byUserId: p.userId, ...e, note: e.note || null });
  await writeAudit(tx, { tenantId: tyre.tenantId, actorUserId: p.userId, action: `tyre.${e.kind.toLowerCase()}`, entity: 'tyre', entityId: tyre.id, after: e });
}
const touch = { updatedAt: new Date(), version: sql`${schema.tyre.version} + 1` };

// ------------------------------------------------------------------ list
tyreRoutes.get('/tyres', requirePermission('vehicle:read'), async (c) => {
  const p = c.get('principal');
  const status = c.req.query('status');
  const vehicleId = c.req.query('vehicleId');
  if (status && !(TYRE_STATUSES as readonly string[]).includes(status)) throw new AppError('VALIDATION', 'Unknown status');
  if (vehicleId && !/^[0-9a-f-]{36}$/i.test(vehicleId)) throw new AppError('VALIDATION', 'Unknown truck');
  const rows = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx
      .select({ tyre: schema.tyre, registrationNo: schema.vehicle.registrationNo, odometerKm: schema.vehicle.odometerKm })
      .from(schema.tyre)
      .leftJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.tyre.vehicleId), eq(schema.vehicle.tenantId, schema.tyre.tenantId)))
      .orderBy(asc(schema.tyre.serialNo))
      .limit(5000),
  );
  const all = rows.map((r) => view(r.tyre, r.registrationNo != null && r.odometerKm != null ? { registrationNo: r.registrationNo, odometerKm: r.odometerKm } : null));
  const inUse = all.filter((t) => t.status !== 'SCRAPPED');
  const brands = new Map<string, { brand: string; tyres: number; totalKm: number; totalCost: number }>();
  for (const t of all) {
    const b = brands.get(t.brand.toLowerCase()) ?? { brand: t.brand, tyres: 0, totalKm: 0, totalCost: 0 };
    b.tyres += 1;
    b.totalKm += t.totalKm;
    b.totalCost += t.totalCost;
    brands.set(t.brand.toLowerCase(), b);
  }
  const items = all
    .filter((t) => (!status || t.status === status) && (!vehicleId || (t.vehicleId === vehicleId && t.status === 'FITTED')))
    .sort((a, b) => (a.status === 'SCRAPPED' ? 1 : 0) - (b.status === 'SCRAPPED' ? 1 : 0) || compareWear(a, b) || a.serialNo.localeCompare(b.serialNo));
  return c.json({
    summary: {
      fitted: inUse.filter((t) => t.status === 'FITTED').length,
      inStock: inUse.filter((t) => t.status === 'IN_STOCK').length,
      atRetread: inUse.filter((t) => t.status === 'AT_RETREAD').length,
      needAttention: inUse.filter((t) => t.status === 'FITTED' && t.wear !== 'OK').length,
      scrapped: all.length - inUse.length,
    },
    brands: [...brands.values()]
      .map((b) => ({ ...b, totalCost: round2(b.totalCost), costPerKm: b.totalKm > 0 ? round2(b.totalCost / b.totalKm) : null }))
      .sort((a, b) => (a.costPerKm ?? Infinity) - (b.costPerKm ?? Infinity) || a.brand.localeCompare(b.brand)),
    items,
  });
});

tyreRoutes.get('/tyres/:id', requirePermission('vehicle:read'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [found] = await tx.select().from(schema.tyre).where(eq(schema.tyre.id, id));
    const tyre = assertFound(found, 'Tyre');
    const events = await tx
      .select({ event: schema.tyreEvent, registrationNo: schema.vehicle.registrationNo })
      .from(schema.tyreEvent)
      .leftJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.tyreEvent.vehicleId), eq(schema.vehicle.tenantId, schema.tyreEvent.tenantId)))
      .where(eq(schema.tyreEvent.tyreId, id))
      .orderBy(desc(schema.tyreEvent.on), desc(schema.tyreEvent.createdAt));
    return {
      ...view(tyre, await vehicleOf(tx, tyre)),
      events: events.map((r) => ({ ...r.event, registrationNo: r.registrationNo, positionLabel: r.event.position ? tyrePositionLabel(r.event.position) : null })),
    };
  });
  return c.json(out);
});

// ------------------------------------------------------------------ buy
tyreRoutes.post('/tyres', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, tyreSchema);
  if (input.purchasedOn > todayIst()) throw new AppError('VALIDATION', 'The date cannot be in the future', [{ path: 'purchasedOn', message: 'Cannot be in the future' }]);
  const tyre = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [dupe] = await tx.select({ id: schema.tyre.id }).from(schema.tyre).where(eq(schema.tyre.serialNo, input.serialNo));
    if (dupe) throw new AppError('CONFLICT', `A tyre with serial number ${input.serialNo} is already recorded`);
    const { retreaded, cost, ...rest } = input;
    const [t] = await tx
      .insert(schema.tyre)
      .values({ tenantId, ...rest, model: rest.model || null, supplier: rest.supplier || null, purchaseCost: cost, totalCost: cost, retreadCount: retreaded ? 1 : 0 })
      .returning();
    await record(tx, p, t!, { kind: 'PURCHASED', on: input.purchasedOn, cost, note: input.supplier });
    return view(t!, null);
  });
  return c.json(tyre, 201);
});

// ------------------------------------------------------------------ fit and remove
tyreRoutes.post('/tyres/:id/fit', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const input = await parseBody(c, tyreFitSchema);
  notInFuture(input.on);
  const tyre = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await lockTyre(tx, id);
    if (before.status !== 'IN_STOCK') throw new AppError('CONFLICT', before.status === 'FITTED' ? 'This tyre is already on a truck; take it off first' : `This tyre is ${before.status === 'AT_RETREAD' ? 'away for retreading' : 'scrapped'}`);
    if (input.on < before.purchasedOn) throw new AppError('VALIDATION', 'A tyre cannot be fitted before it was bought', [{ path: 'on', message: 'Before the purchase date' }]);
    const vehicle = await lockVehicle(tx, input.vehicleId);
    if (vehicle.status === 'INACTIVE') throw new AppError('CONFLICT', `${vehicle.registrationNo} is deactivated`);
    const [taken] = await tx
      .select({ serialNo: schema.tyre.serialNo })
      .from(schema.tyre)
      .where(and(eq(schema.tyre.vehicleId, vehicle.id), eq(schema.tyre.position, input.position), eq(schema.tyre.status, 'FITTED')));
    if (taken) throw new AppError('CONFLICT', `${vehicle.registrationNo} already has tyre ${taken.serialNo} at ${tyrePositionLabel(input.position).toLowerCase()}; take that one off first`);
    const reading = input.odometerKm ?? vehicle.odometerKm;
    const [t] = await tx
      .update(schema.tyre)
      .set({ status: 'FITTED', vehicleId: vehicle.id, position: input.position, fittedOn: input.on, fittedKm: reading, ...touch })
      .where(eq(schema.tyre.id, id))
      .returning();
    if (reading > vehicle.odometerKm) await tx.update(schema.vehicle).set({ odometerKm: reading, updatedAt: new Date() }).where(eq(schema.vehicle.id, vehicle.id));
    await record(tx, p, t!, { kind: 'FITTED', on: input.on, vehicleId: vehicle.id, position: input.position, odometerKm: reading });
    return view(t!, { registrationNo: vehicle.registrationNo, odometerKm: Math.max(vehicle.odometerKm, reading) });
  });
  return c.json(tyre);
});

tyreRoutes.post('/tyres/:id/remove', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const input = await parseBody(c, tyreRemoveSchema);
  notInFuture(input.on);
  const tyre = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await lockTyre(tx, id);
    if (before.status !== 'FITTED' || !before.vehicleId) throw new AppError('CONFLICT', 'This tyre is not on a truck');
    if (before.fittedOn && input.on < before.fittedOn) throw new AppError('VALIDATION', 'A tyre cannot come off before it was fitted', [{ path: 'on', message: 'Before the date it was fitted' }]);
    const vehicle = await lockVehicle(tx, before.vehicleId);
    const reading = input.odometerKm ?? vehicle.odometerKm;
    const fittedKm = before.fittedKm ?? reading;
    if (reading < fittedKm) throw new AppError('VALIDATION', 'The odometer cannot go back', [{ path: 'odometerKm', message: `Below ${fittedKm} km recorded when it was fitted` }]);
    const ran = reading - fittedKm;
    const status = input.to === 'STOCK' ? 'IN_STOCK' : input.to === 'RETREAD' ? 'AT_RETREAD' : 'SCRAPPED';
    const [t] = await tx
      .update(schema.tyre)
      .set({
        status,
        vehicleId: null,
        position: null,
        fittedOn: null,
        fittedKm: null,
        lifeKm: before.lifeKm + ran,
        totalKm: before.totalKm + ran,
        ...(status === 'SCRAPPED' ? { scrappedOn: input.on, scrapReason: input.note || input.reason.toLowerCase() } : {}),
        ...touch,
      })
      .where(eq(schema.tyre.id, id))
      .returning();
    if (reading > vehicle.odometerKm) await tx.update(schema.vehicle).set({ odometerKm: reading, updatedAt: new Date() }).where(eq(schema.vehicle.id, vehicle.id));
    await record(tx, p, t!, { kind: 'REMOVED', on: input.on, vehicleId: vehicle.id, position: before.position, odometerKm: reading, kmRun: ran, reason: input.reason, note: input.note });
    if (status === 'AT_RETREAD') await record(tx, p, t!, { kind: 'SENT_FOR_RETREAD', on: input.on });
    if (status === 'SCRAPPED') await record(tx, p, t!, { kind: 'SCRAPPED', on: input.on, reason: input.reason, note: input.note });
    return view(t!, null);
  });
  return c.json(tyre);
});

// ------------------------------------------------------------------ tread check
tyreRoutes.post('/tyres/:id/inspect', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const input = await parseBody(c, tyreInspectSchema);
  notInFuture(input.on);
  const tyre = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await lockTyre(tx, id);
    if (before.status === 'SCRAPPED') throw new AppError('CONFLICT', 'This tyre is scrapped');
    const latest = !before.treadCheckedOn || input.on >= before.treadCheckedOn;
    const [t] = latest
      ? await tx.update(schema.tyre).set({ treadMm: input.treadMm, treadCheckedOn: input.on, ...touch }).where(eq(schema.tyre.id, id)).returning()
      : [before];
    const vehicle = await vehicleOf(tx, before);
    await record(tx, p, before, { kind: 'INSPECTED', on: input.on, vehicleId: before.vehicleId, position: before.position, odometerKm: vehicle?.odometerKm ?? null, treadMm: input.treadMm, pressurePsi: input.pressurePsi ?? null, note: input.note });
    return view(t!, vehicle);
  });
  return c.json(tyre);
});

// ------------------------------------------------------------------ retread and scrap
tyreRoutes.post('/tyres/:id/send-for-retread', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const input = await parseBody(c, tyreSendForRetreadSchema);
  notInFuture(input.on);
  const tyre = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await lockTyre(tx, id);
    if (before.status !== 'IN_STOCK') throw new AppError('CONFLICT', before.status === 'FITTED' ? 'Take the tyre off the truck first' : 'Only a tyre in stock can be sent for retreading');
    const [t] = await tx.update(schema.tyre).set({ status: 'AT_RETREAD', ...touch }).where(eq(schema.tyre.id, id)).returning();
    await record(tx, p, t!, { kind: 'SENT_FOR_RETREAD', on: input.on, note: [input.retreader, input.note].filter(Boolean).join(': ') });
    return view(t!, null);
  });
  return c.json(tyre);
});

tyreRoutes.post('/tyres/:id/retread-done', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const input = await parseBody(c, tyreRetreadDoneSchema);
  notInFuture(input.on);
  const tyre = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await lockTyre(tx, id);
    if (before.status !== 'AT_RETREAD') throw new AppError('CONFLICT', 'This tyre is not away for retreading');
    // A retread starts a new life: the distance counter for wear starts again, the cost adds up.
    const [t] = await tx
      .update(schema.tyre)
      .set({ status: 'IN_STOCK', retreadCount: before.retreadCount + 1, totalCost: round2(before.totalCost + input.cost), lifeKm: 0, expectedLifeKm: input.expectedLifeKm, treadMm: null, treadCheckedOn: null, ...touch })
      .where(eq(schema.tyre.id, id))
      .returning();
    await record(tx, p, t!, { kind: 'RETREADED', on: input.on, cost: input.cost, note: input.note });
    return view(t!, null);
  });
  return c.json(tyre);
});

tyreRoutes.post('/tyres/:id/scrap', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const input = await parseBody(c, tyreScrapSchema);
  notInFuture(input.on);
  const tyre = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await lockTyre(tx, id);
    if (before.status === 'SCRAPPED') throw new AppError('CONFLICT', 'This tyre is already scrapped');
    if (before.status === 'FITTED') throw new AppError('CONFLICT', 'Take the tyre off the truck first');
    const [t] = await tx.update(schema.tyre).set({ status: 'SCRAPPED', scrappedOn: input.on, scrapReason: input.reason, ...touch }).where(eq(schema.tyre.id, id)).returning();
    await record(tx, p, t!, { kind: 'SCRAPPED', on: input.on, reason: input.reason });
    return view(t!, null);
  });
  return c.json(tyre);
});
