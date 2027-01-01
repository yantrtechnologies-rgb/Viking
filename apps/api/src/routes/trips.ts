import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  assignTripSchema,
  BLOCKING_DOCUMENTS,
  CREW_STAGES,
  TRIP_STATUSES,
  TRIP_TRANSITIONS,
  tripSchema,
  tripStatusSchema,
  VEHICLE_STATUS_FOR_TRIP,
  type TripStatus,
} from '@viking/domain';
import type { AppEnv, Principal } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requireOperator, requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { finalizeCargo } from './cargo.js';
import { freightDetail, quoteFreight } from '../pricing.js';
import { todayIst } from '../ledger.js';
import { recordGpsDistance } from './tripExtras.js';

export const tripRoutes = new Hono<AppEnv>();

const ACTIVE_STATUSES: TripStatus[] = ['ASSIGNED', 'TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING'];

/** Who may see trips: everyone with trip:read, or crew (trip:progress) for their own trips. */
function tripVisibility(p: Principal): 'all' | 'own' {
  if (p.permissions.has('trip:read')) return 'all';
  if (p.permissions.has('trip:progress') && !p.fleetOwnerId) return 'own';
  throw new AppError('FORBIDDEN', 'Missing permission trip:read');
}

async function isCrew(tx: Tx, tripId: string, userId: string | null): Promise<boolean> {
  if (!userId) return false;
  const [row] = await tx
    .select({ u: schema.tripCrew.userId })
    .from(schema.tripCrew)
    .where(and(eq(schema.tripCrew.tripId, tripId), eq(schema.tripCrew.userId, userId)));
  return Boolean(row);
}

/** Gapless per-month trip numbers, e.g. TRP-2612-0007, safe under concurrency (row lock on the counter). */
async function nextTripNo(tx: Tx, tenantId: string): Promise<string> {
  const now = new Date();
  const period = `${String(now.getUTCFullYear()).slice(2)}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const [row] = await tx
    .insert(schema.tripCounter)
    .values({ tenantId, period, lastValue: 1 })
    .onConflictDoUpdate({
      target: [schema.tripCounter.tenantId, schema.tripCounter.period],
      set: { lastValue: sql`${schema.tripCounter.lastValue} + 1` },
    })
    .returning({ n: schema.tripCounter.lastValue });
  return `TRP-${period}-${String(row!.n).padStart(4, '0')}`;
}

tripRoutes.get('/', async (c) => {
  const p = c.get('principal');
  const visibility = tripVisibility(p);
  const status = c.req.query('status');
  if (status && !(TRIP_STATUSES as readonly string[]).includes(status)) throw new AppError('VALIDATION', 'Unknown status');
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const conditions = [status ? eq(schema.trip.status, status) : undefined];
    if (visibility === 'own') {
      const mine = await tx
        .select({ id: schema.tripCrew.tripId })
        .from(schema.tripCrew)
        .where(eq(schema.tripCrew.userId, p.userId!));
      if (!mine.length) return [];
      conditions.push(inArray(schema.trip.id, mine.map((m) => m.id)));
    }
    const rows = await tx
      .select({
        id: schema.trip.id,
        tripNo: schema.trip.tripNo,
        status: schema.trip.status,
        tripType: schema.trip.tripType,
        customerName: schema.customer.name,
        registrationNo: schema.vehicle.registrationNo,
        plannedStart: schema.trip.plannedStart,
        freightAmount: schema.trip.freightAmount,
        version: schema.trip.version,
      })
      .from(schema.trip)
      .leftJoin(schema.customer, and(eq(schema.customer.id, schema.trip.customerId), eq(schema.customer.tenantId, schema.trip.tenantId)))
      .leftJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.trip.vehicleId), eq(schema.vehicle.tenantId, schema.trip.tenantId)))
      .where(and(...conditions.filter(Boolean)))
      .orderBy(desc(schema.trip.createdAt))
      .limit(300);
    if (!rows.length) return [];
    const stops = await tx
      .select({ tripId: schema.tripStop.tripId, kind: schema.tripStop.kind, name: schema.tripStop.name, seq: schema.tripStop.seq })
      .from(schema.tripStop)
      .where(inArray(schema.tripStop.tripId, rows.map((r) => r.id)));
    return rows.map((r) => {
      const s = stops.filter((x) => x.tripId === r.id).sort((a, b) => a.seq - b.seq);
      const from = s.find((x) => x.kind === 'PICKUP')?.name;
      const to = s.filter((x) => x.kind === 'DELIVERY').at(-1)?.name;
      return { ...r, route: from && to ? `${from} to ${to}` : null };
    });
  });
  return c.json({ items });
});

tripRoutes.post('/', requirePermission('trip:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const input = await parseBody(c, tripSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    if (input.customerId) {
      const [cust] = await tx.select({ status: schema.customer.status }).from(schema.customer).where(eq(schema.customer.id, input.customerId));
      if (assertFound(cust, 'Customer').status !== 'ACTIVE') throw new AppError('VALIDATION', 'This customer is inactive');
    }
    const tripNo = await nextTripNo(tx, tenantId);
    // No freight entered: take it from the customer's (or the standard) rate card when a lane fits.
    let priced: { freightAmount: number; rateLaneId: string; freightSource: 'RATE_CARD'; freightDetail: unknown } | null = null;
    if (input.freightAmount === undefined && input.customerId && input.tripType === 'DELIVERY') {
      const deliveries = input.stops.filter((s) => s.kind === 'DELIVERY');
      const r = await quoteFreight(tx, {
        customerId: input.customerId,
        origin: input.stops.find((s) => s.kind === 'PICKUP')!.name,
        destination: deliveries.at(-1)!.name,
        deliveries: deliveries.length,
        date: input.plannedStart ? new Date(new Date(input.plannedStart).getTime() + 330 * 60_000).toISOString().slice(0, 10) : todayIst(),
      });
      if (r.found && 'quote' in r) priced = { freightAmount: r.quote.amount, rateLaneId: r.lane.id, freightSource: 'RATE_CARD', freightDetail: freightDetail(r) };
    }
    const [t] = await tx
      .insert(schema.trip)
      .values({
        tenantId,
        tripNo,
        tripType: input.tripType,
        customerId: input.customerId,
        goodsSummary: input.goodsSummary,
        freightAmount: input.freightAmount,
        ...(priced ? { ...priced, freightDetail: priced.freightDetail as never } : {}),
        plannedStart: input.plannedStart ? new Date(input.plannedStart) : undefined,
        plannedEnd: input.plannedEnd ? new Date(input.plannedEnd) : undefined,
        notes: input.notes,
        createdBy: p.userId,
      })
      .returning();
    const trip = assertFound(t, 'Trip');
    await tx.insert(schema.tripStop).values(
      input.stops.map((s, i) => ({
        tenantId,
        tripId: trip.id,
        seq: i + 1,
        kind: s.kind,
        name: s.name,
        address: s.address,
        lat: s.lat,
        lng: s.lng,
        plannedAt: s.plannedAt ? new Date(s.plannedAt) : undefined,
      })),
    );
    await tx.insert(schema.tripStatusHistory).values({ tenantId, tripId: trip.id, toStatus: 'BOOKED', actorUserId: p.userId });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'trip.booked', entity: 'trip', entityId: trip.id, after: { tripNo, ...input } });
    return trip;
  });
  return c.json(row, 201);
});

tripRoutes.get('/:id', async (c) => {
  const p = c.get('principal');
  const visibility = tripVisibility(p);
  const id = idParam(c);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, id));
    const trip = assertFound(t, 'Trip');
    if (visibility === 'own' && !(await isCrew(tx, id, p.userId))) throw new AppError('NOT_FOUND', 'Trip not found');
    const [stops, crew, history] = await Promise.all([
      tx.select().from(schema.tripStop).where(eq(schema.tripStop.tripId, id)).orderBy(asc(schema.tripStop.seq)),
      tx
        .select({ userId: schema.tripCrew.userId, crewRole: schema.tripCrew.crewRole, fullName: schema.appUser.fullName, phone: schema.appUser.phone })
        .from(schema.tripCrew)
        .innerJoin(schema.appUser, and(eq(schema.appUser.id, schema.tripCrew.userId), eq(schema.appUser.tenantId, schema.tripCrew.tenantId)))
        .where(eq(schema.tripCrew.tripId, id)),
      tx.select().from(schema.tripStatusHistory).where(eq(schema.tripStatusHistory.tripId, id)).orderBy(asc(schema.tripStatusHistory.id)),
    ]);
    const [vehicle] = trip.vehicleId
      ? await tx
          .select({ id: schema.vehicle.id, registrationNo: schema.vehicle.registrationNo, vehicleType: schema.vehicle.vehicleType })
          .from(schema.vehicle)
          .where(eq(schema.vehicle.id, trip.vehicleId))
      : [];
    const [customer] = trip.customerId
      ? await tx.select({ id: schema.customer.id, name: schema.customer.name }).from(schema.customer).where(eq(schema.customer.id, trip.customerId))
      : [];
    return {
      ...trip,
      // How the customer's freight was priced is the company's business, not the fleet owner's or crew's.
      freightDetail: p.permissions.has('trip:write') && !p.fleetOwnerId ? trip.freightDetail : null,
      vehicle: vehicle ?? null,
      customer: customer ?? null,
      stops,
      crew,
      history,
      nextStatuses: TRIP_TRANSITIONS[trip.status as TripStatus].filter((s) => s !== 'INVOICED' && s !== 'PAID'),
    };
  });
  return c.json(result);
});

/** Assigns (or reassigns) the truck and crew. Refuses trucks that are busy, off the road, or have expired papers. */
tripRoutes.post('/:id/assign', requirePermission('trip:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, assignTripSchema);
  if (input.helperUserId && input.helperUserId === input.driverUserId) {
    throw new AppError('VALIDATION', 'The driver and helper must be different people');
  }
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, id)).for('update');
    const trip = assertFound(t, 'Trip');
    if (trip.status !== 'BOOKED' && trip.status !== 'ASSIGNED') {
      throw new AppError('CONFLICT', 'The truck can only be changed before it reaches the pickup');
    }
    if (trip.version !== input.version) throw new AppError('CONFLICT', 'This trip was changed by someone else; reload and try again');

    const [v] = await tx.select().from(schema.vehicle).where(eq(schema.vehicle.id, input.vehicleId)).for('update');
    const vehicle = assertFound(v, 'Vehicle');
    if (vehicle.id !== trip.vehicleId && vehicle.status !== 'AVAILABLE') {
      throw new AppError('CONFLICT', `${vehicle.registrationNo} is ${vehicle.status.toLowerCase().replace(/_/g, ' ')}, not available`);
    }
    const today = new Date().toISOString().slice(0, 10);
    const docs = await tx
      .select({ docType: schema.vehicleDocument.docType, validTo: sql<string>`max(${schema.vehicleDocument.validTo})` })
      .from(schema.vehicleDocument)
      .where(and(eq(schema.vehicleDocument.vehicleId, vehicle.id), inArray(schema.vehicleDocument.docType, [...BLOCKING_DOCUMENTS])))
      .groupBy(schema.vehicleDocument.docType);
    const expired = docs.filter((d) => String(d.validTo) < today).map((d) => d.docType);
    if (expired.length) {
      throw new AppError('VALIDATION', `${vehicle.registrationNo} cannot be dispatched: expired ${expired.join(', ').toLowerCase().replace(/_/g, ' ')}`);
    }

    // Crew must be active staff with the matching role, not a vendor login, and not on another live trip.
    const crewIds = [input.driverUserId, ...(input.helperUserId ? [input.helperUserId] : [])];
    const people = await tx
      .select({ id: schema.appUser.id, status: schema.appUser.status, fleetOwnerId: schema.appUser.fleetOwnerId, role: schema.role.name })
      .from(schema.appUser)
      .innerJoin(schema.userRole, and(eq(schema.userRole.userId, schema.appUser.id), eq(schema.userRole.tenantId, schema.appUser.tenantId)))
      .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId))
      .where(inArray(schema.appUser.id, crewIds));
    const check = (userId: string, role: string, label: string) => {
      const rows = people.filter((x) => x.id === userId);
      if (!rows.length || rows[0]!.status === 'DISABLED' || rows[0]!.fleetOwnerId) throw new AppError('VALIDATION', `Choose an active ${label}`);
      if (!rows.some((x) => x.role === role)) throw new AppError('VALIDATION', `The selected ${label} does not have the ${label} role`);
    };
    check(input.driverUserId, 'DRIVER', 'driver');
    if (input.helperUserId) check(input.helperUserId, 'HELPER', 'helper');
    const busy = await tx
      .select({ userId: schema.tripCrew.userId, tripNo: schema.trip.tripNo })
      .from(schema.tripCrew)
      .innerJoin(schema.trip, and(eq(schema.trip.id, schema.tripCrew.tripId), eq(schema.trip.tenantId, schema.tripCrew.tenantId)))
      .where(and(inArray(schema.tripCrew.userId, crewIds), inArray(schema.trip.status, ACTIVE_STATUSES), sql`${schema.trip.id} <> ${id}`));
    if (busy.length) throw new AppError('CONFLICT', `A crew member is already on trip ${busy[0]!.tripNo}`);

    if (trip.vehicleId && trip.vehicleId !== vehicle.id) {
      await tx.update(schema.vehicle).set({ status: 'AVAILABLE', updatedAt: new Date() }).where(eq(schema.vehicle.id, trip.vehicleId));
    }
    await tx.update(schema.vehicle).set({ status: 'ASSIGNED', updatedAt: new Date() }).where(eq(schema.vehicle.id, vehicle.id));
    await tx.delete(schema.tripCrew).where(eq(schema.tripCrew.tripId, id));
    await tx.insert(schema.tripCrew).values([
      { tenantId, tripId: id, userId: input.driverUserId, crewRole: 'DRIVER' },
      ...(input.helperUserId ? [{ tenantId, tripId: id, userId: input.helperUserId, crewRole: 'HELPER' }] : []),
    ]);
    const [updated] = await tx
      .update(schema.trip)
      .set({ vehicleId: vehicle.id, ownerId: vehicle.ownerId, status: 'ASSIGNED', version: trip.version + 1, updatedAt: new Date() })
      .where(eq(schema.trip.id, id))
      .returning();
    if (trip.status !== 'ASSIGNED') {
      await tx.insert(schema.tripStatusHistory).values({ tenantId, tripId: id, fromStatus: trip.status, toStatus: 'ASSIGNED', actorUserId: p.userId });
    }
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: trip.status === 'ASSIGNED' ? 'trip.reassigned' : 'trip.assigned',
      entity: 'trip',
      entityId: id,
      before: { vehicleId: trip.vehicleId },
      after: { vehicleId: vehicle.id, driverUserId: input.driverUserId, helperUserId: input.helperUserId ?? null },
    });
    return updated;
  });
  return c.json(row);
});

/** Moves a trip to its next stage. Crew can record operational stages on their own trips only. */
tripRoutes.post('/:id/status', async (c) => {
  const p = c.get('principal');
  if (p.fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  // Who may move trips at all is settled before the request is read.
  if (!p.permissions.has('trip:write') && !p.permissions.has('trip:progress')) throw new AppError('FORBIDDEN', 'Missing permission trip:write');
  const input = await parseBody(c, tripStatusSchema);
  if (input.status === 'INVOICED' || input.status === 'PAID') {
    throw new AppError('VALIDATION', 'Invoicing and payment are recorded by the billing module');
  }
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, id)).for('update');
    const trip = assertFound(t, 'Trip');
    const canWrite = p.permissions.has('trip:write');
    const crewMove = CREW_STAGES.includes(input.status) && p.permissions.has('trip:progress') && (await isCrew(tx, id, p.userId));
    if (!canWrite && !crewMove) {
      if (!p.permissions.has('trip:read') && !(await isCrew(tx, id, p.userId))) throw new AppError('NOT_FOUND', 'Trip not found');
      throw new AppError('FORBIDDEN', 'You cannot move this trip to that stage');
    }
    if (trip.version !== input.version) throw new AppError('CONFLICT', 'This trip was changed by someone else; reload and try again');
    const from = trip.status as TripStatus;
    if (!TRIP_TRANSITIONS[from].includes(input.status)) {
      throw new AppError('CONFLICT', `A trip that is ${from.toLowerCase().replace(/_/g, ' ')} cannot move to ${input.status.toLowerCase().replace(/_/g, ' ')}`);
    }
    if (input.status !== 'CANCELLED' && !trip.vehicleId) throw new AppError('VALIDATION', 'Assign a truck first');
    if (input.status === 'POD_VERIFIED') {
      // The same rules as verifying the delivery papers themselves: this is not a way round them.
      if (!p.permissions.has('pod:verify')) throw new AppError('FORBIDDEN', 'Missing permission pod:verify');
      const pending = await tx
        .select({ id: schema.proofOfDelivery.id })
        .from(schema.proofOfDelivery)
        .where(and(eq(schema.proofOfDelivery.tripId, id), ne(schema.proofOfDelivery.status, 'VERIFIED')));
      if (pending.length) throw new AppError('CONFLICT', `Verify the ${pending.length} proof${pending.length === 1 ? '' : 's'} of delivery first`);
      const open = await tx
        .select({ id: schema.discrepancyCase.id })
        .from(schema.discrepancyCase)
        .where(and(eq(schema.discrepancyCase.tripId, id), inArray(schema.discrepancyCase.status, ['OPEN', 'INVESTIGATING'])));
      if (open.length) throw new AppError('CONFLICT', `Resolve the ${open.length} open discrepancy case${open.length === 1 ? '' : 's'} first`);
    }

    const now = new Date();
    // A move sent late (no signal) keeps the time it happened: not in the future, at most a
    // week back, and never before the trip's previous stage.
    let at = now;
    if (input.happenedAt) {
      const claimed = new Date(input.happenedAt);
      if (claimed.getTime() > now.getTime() + 5 * 60_000) throw new AppError('VALIDATION', 'The stage time is in the future; check the phone clock');
      if (now.getTime() - claimed.getTime() > 7 * 86_400_000) throw new AppError('VALIDATION', 'The stage time is more than a week old');
      const [prev] = await tx
        .select({ at: schema.tripStatusHistory.createdAt })
        .from(schema.tripStatusHistory)
        .where(eq(schema.tripStatusHistory.tripId, id))
        .orderBy(desc(schema.tripStatusHistory.id))
        .limit(1);
      at = new Date(Math.min(now.getTime(), Math.max(claimed.getTime(), prev?.at.getTime() ?? 0)));
    }
    const [updated] = await tx
      .update(schema.trip)
      .set({
        status: input.status,
        version: trip.version + 1,
        updatedAt: now,
        ...(input.status === 'IN_TRANSIT' && !trip.actualStart ? { actualStart: at } : {}),
        ...(input.status === 'UNLOADED' ? { actualEnd: at } : {}),
      })
      .where(eq(schema.trip.id, id))
      .returning();
    if (input.status === 'UNLOADED') await finalizeCargo(tx, tenantId, id);
    const vehicleStatus = VEHICLE_STATUS_FOR_TRIP[input.status];
    if (vehicleStatus && trip.vehicleId) {
      await tx.update(schema.vehicle).set({ status: vehicleStatus, updatedAt: now }).where(eq(schema.vehicle.id, trip.vehicleId));
    }
    await tx.insert(schema.tripStatusHistory).values({
      tenantId,
      tripId: id,
      fromStatus: from,
      toStatus: input.status,
      actorUserId: p.userId,
      note: input.note,
      lat: input.lat,
      lng: input.lng,
      createdAt: at,
    });
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'trip.status_changed',
      entity: 'trip',
      entityId: id,
      before: { status: from },
      after: { status: input.status, note: input.note ?? null },
    });
    return updated;
  });
  // Kept for reports; a failure here must never undo or hide the stage change.
  if (input.status === 'UNLOADED') {
    await recordGpsDistance(c.get('deps'), tenantId, id).catch((err) => console.error(JSON.stringify({ level: 'error', msg: 'gps distance not recorded', tripId: id, error: String((err as Error).message) })));
  }
  return c.json(row);
});
