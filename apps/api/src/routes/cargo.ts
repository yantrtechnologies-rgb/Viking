import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  DISCREPANCY_STATUSES,
  discrepancyUpdateSchema,
  evidenceRequestSchema,
  loadingSchema,
  podDecisionSchema,
  reconcileItem,
  type Handover,
  tripItemSchema,
  unloadingSchema,
} from '@viking/domain';
import type { AppEnv, Principal } from '../context.js';
import { assertFound, idParam, parseBody, onceOnly } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const cargoRoutes = new Hono<AppEnv>();

/** Who may act on a trip's cargo: operators (trip:write) or the trip's own crew. */
async function tripFor(tx: Tx, p: Principal, tripId: string, mode: 'read' | 'write') {
  const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, tripId));
  const trip = assertFound(t, 'Trip');
  const [crew] = p.userId
    ? await tx
        .select({ u: schema.tripCrew.userId })
        .from(schema.tripCrew)
        .where(and(eq(schema.tripCrew.tripId, tripId), eq(schema.tripCrew.userId, p.userId)))
    : [];
  const operator = p.permissions.has('trip:write') && !p.fleetOwnerId;
  if (mode === 'read' && !(p.permissions.has('trip:read') || crew)) throw new AppError('NOT_FOUND', 'Trip not found');
  if (mode === 'write' && !(operator || (crew && p.permissions.has('cargo:write')))) {
    throw new AppError(crew || p.permissions.has('trip:read') ? 'FORBIDDEN' : 'NOT_FOUND', crew || p.permissions.has('trip:read') ? 'You cannot record cargo on this trip' : 'Trip not found');
  }
  return trip;
}

async function linkEvidence(tx: Tx, tenantId: string, tripId: string, eventId: string, ids: string[]) {
  if (!ids.length) return;
  const found = await tx
    .select({ id: schema.evidenceFile.id })
    .from(schema.evidenceFile)
    .where(and(inArray(schema.evidenceFile.id, ids), eq(schema.evidenceFile.tripId, tripId)));
  if (found.length !== new Set(ids).size) throw new AppError('VALIDATION', 'Some photos do not belong to this trip');
  await tx.insert(schema.cargoEventEvidence).values([...new Set(ids)].map((evidenceId) => ({ tenantId, eventId, evidenceId })));
}

async function existingEvent(tx: Tx, key: string) {
  const [e] = await tx.select().from(schema.cargoEvent).where(eq(schema.cargoEvent.idempotencyKey, key));
  return e;
}

/** Per item: total loaded, every delivery so far, and shortage / excess already reported. */
async function itemLedger(tx: Tx, tripId: string) {
  const lines = await tx
    .select({ line: schema.cargoEventLine, kind: schema.cargoEvent.kind, eventId: schema.cargoEvent.id, at: schema.cargoEvent.recordedAt })
    .from(schema.cargoEventLine)
    .innerJoin(schema.cargoEvent, and(eq(schema.cargoEvent.id, schema.cargoEventLine.eventId), eq(schema.cargoEvent.tenantId, schema.cargoEventLine.tenantId)))
    .where(eq(schema.cargoEvent.tripId, tripId));
  const cases = await tx
    .select({ itemId: schema.discrepancyCase.tripItemId, kind: schema.discrepancyCase.kind, qty: schema.discrepancyCase.quantity })
    .from(schema.discrepancyCase)
    .where(eq(schema.discrepancyCase.tripId, tripId));
  return (itemId: string) => {
    const mine = lines.filter((l) => l.line.tripItemId === itemId);
    const loads = mine.filter((l) => l.kind === 'LOADING');
    const drops = mine.filter((l) => l.kind === 'UNLOADING');
    const reported = (k: string) => cases.filter((c) => c.itemId === itemId && c.kind === k).reduce((s, c) => s + c.qty, 0);
    return {
      loaded: loads.reduce((s, l) => s + l.line.qtyGood + l.line.qtyDamaged, 0),
      hasLoading: loads.length > 0,
      deliveries: drops.map((d): Handover => ({ good: d.line.qtyGood, damaged: d.line.qtyDamaged, rejected: d.line.qtyRejected })),
      lastEventId: [...drops, ...loads].sort((a, b) => +b.at - +a.at)[0]?.eventId ?? null,
      alreadyReported: { SHORTAGE: reported('SHORTAGE'), EXCESS: reported('EXCESS') },
    };
  };
}

async function openCases(tx: Tx, tenantId: string, tripId: string, item: { id: string; quantity: number; declaredValue: number | null }, eventId: string, found: Array<{ kind: string; quantity: number }>) {
  const unitValue = item.declaredValue ? item.declaredValue / item.quantity : null;
  const created = [];
  for (const d of found) {
    const [cs] = await tx
      .insert(schema.discrepancyCase)
      .values({ tenantId, tripId, tripItemId: item.id, eventId, kind: d.kind, quantity: d.quantity, valueEstimate: unitValue !== null ? Math.round(unitValue * d.quantity * 100) / 100 : null })
      .returning();
    created.push(cs!);
  }
  return created;
}

/**
 * Final check when the trip is unloaded: every loaded item whose deliveries were not
 * already closed off at its own delivery stop is reconciled now, so nothing short goes unnoticed.
 */
export async function finalizeCargo(tx: Tx, tenantId: string, tripId: string) {
  const items = await tx.select().from(schema.tripItem).where(eq(schema.tripItem.tripId, tripId));
  const ledger = await itemLedger(tx, tripId);
  const created = [];
  for (const item of items) {
    const l = ledger(item.id);
    if (!l.hasLoading || !l.lastEventId) continue;
    const found = reconcileItem({ loaded: l.loaded, deliveredSoFar: l.deliveries, deliveryComplete: true, alreadyReported: l.alreadyReported });
    created.push(...(await openCases(tx, tenantId, tripId, item, l.lastEventId, found)));
  }
  if (created.length) {
    // A delivery with a new case can no longer be verified as it stands.
    const events = [...new Set(created.map((c) => c.eventId))];
    await tx
      .update(schema.proofOfDelivery)
      .set({ status: 'DISPUTED' })
      .where(and(inArray(schema.proofOfDelivery.unloadingEventId, events), eq(schema.proofOfDelivery.status, 'PENDING')));
  }
  return created;
}

async function assertStop(tx: Tx, tripId: string, stopId: string | undefined, allowed: string[], label: string) {
  if (!stopId) return;
  const [st] = await tx.select({ kind: schema.tripStop.kind }).from(schema.tripStop).where(and(eq(schema.tripStop.id, stopId), eq(schema.tripStop.tripId, tripId)));
  if (!st) throw new AppError('VALIDATION', `The ${label} stop does not belong to this trip`);
  if (!allowed.includes(st.kind)) throw new AppError('VALIDATION', `Choose a ${label} stop`);
}

// ------------------------------------------------------------------ goods on a trip
cargoRoutes.post('/trips/:id/items', requirePermission('cargo:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const tripId = idParam(c);
  const input = await parseBody(c, z.object({ items: z.array(tripItemSchema).min(1).max(200) }));
  const rows = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const trip = await tripFor(tx, p, tripId, 'write');
    if (!p.permissions.has('trip:write')) throw new AppError('FORBIDDEN', 'Only the office adds goods to a trip');
    if (!['BOOKED', 'ASSIGNED', 'TRUCK_ARRIVED'].includes(trip.status)) throw new AppError('CONFLICT', 'Goods can only be added before loading starts');
    for (const i of input.items) {
      await assertStop(tx, tripId, i.pickupStopId, ['PICKUP', 'WAYPOINT'], 'pickup');
      await assertStop(tx, tripId, i.stopId, ['DELIVERY', 'WAYPOINT'], 'delivery');
    }
    const created = await tx.insert(schema.tripItem).values(input.items.map((i) => ({ tenantId, tripId, ...i }))).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'cargo.items_added', entity: 'trip', entityId: tripId, after: input.items });
    return created;
  });
  return c.json({ items: rows }, 201);
});

cargoRoutes.get('/trips/:id/cargo', async (c) => {
  const p = c.get('principal');
  const tripId = idParam(c);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await tripFor(tx, p, tripId, 'read');
    const [items, events, lines, evidence, links, cases, pods] = await Promise.all([
      tx.select().from(schema.tripItem).where(eq(schema.tripItem.tripId, tripId)).orderBy(asc(schema.tripItem.createdAt)),
      tx.select().from(schema.cargoEvent).where(eq(schema.cargoEvent.tripId, tripId)).orderBy(asc(schema.cargoEvent.recordedAt)),
      tx
        .select({ line: schema.cargoEventLine })
        .from(schema.cargoEventLine)
        .innerJoin(schema.cargoEvent, and(eq(schema.cargoEvent.id, schema.cargoEventLine.eventId), eq(schema.cargoEvent.tenantId, schema.cargoEventLine.tenantId)))
        .where(eq(schema.cargoEvent.tripId, tripId)),
      tx
        .select({ id: schema.evidenceFile.id, kind: schema.evidenceFile.kind, contentType: schema.evidenceFile.contentType, capturedAt: schema.evidenceFile.capturedAt, createdAt: schema.evidenceFile.createdAt })
        .from(schema.evidenceFile)
        .where(eq(schema.evidenceFile.tripId, tripId)),
      p.fleetOwnerId
        ? Promise.resolve([] as Array<{ eventId: string; evidenceId: string }>)
        : tx
            .select({ eventId: schema.cargoEventEvidence.eventId, evidenceId: schema.cargoEventEvidence.evidenceId })
            .from(schema.cargoEventEvidence)
            .innerJoin(schema.cargoEvent, eq(schema.cargoEvent.id, schema.cargoEventEvidence.eventId))
            .where(eq(schema.cargoEvent.tripId, tripId)),
      tx.select().from(schema.discrepancyCase).where(eq(schema.discrepancyCase.tripId, tripId)),
      tx.select().from(schema.proofOfDelivery).where(eq(schema.proofOfDelivery.tripId, tripId)),
    ]);
    return {
      items,
      events: events.map((e) => ({
        ...e,
        lines: lines.filter((l) => l.line.eventId === e.id).map((l) => l.line),
        evidenceIds: links.filter((l) => l.eventId === e.id).map((l) => l.evidenceId),
      })),
      evidence,
      discrepancies: cases,
      pods,
    };
  });
  return c.json(result);
});

// ------------------------------------------------------------------ evidence uploads
/**
 * Returns a short-lived URL the phone uploads the photo to directly (no file passes
 * through the API). The record of who, when, where and the file's hash is kept forever.
 */
cargoRoutes.post('/trips/:id/evidence', requirePermission('cargo:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const tripId = idParam(c);
  const input = await parseBody(c, evidenceRequestSchema);
  const deps = c.get('deps');
  if (!deps.evidence) throw new AppError('NOT_FOUND', 'Evidence storage is not configured');
  const ext = input.contentType === 'application/pdf' ? 'pdf' : input.contentType.split('/')[1];
  const key = `tenants/${tenantId}/trips/${tripId}/${input.kind.toLowerCase()}/${randomUUID()}.${ext}`;
  const row = await withScope(deps.db, scopeOf(p), async (tx) => {
    await tripFor(tx, p, tripId, 'write');
    const [e] = await tx
      .insert(schema.evidenceFile)
      .values({
        tenantId,
        tripId,
        kind: input.kind,
        s3Key: key,
        sha256: input.sha256,
        contentType: input.contentType,
        sizeBytes: input.sizeBytes,
        capturedAt: input.capturedAt ? new Date(input.capturedAt) : undefined,
        lat: input.lat,
        lng: input.lng,
        uploadedBy: p.userId,
      })
      .returning({ id: schema.evidenceFile.id });
    return assertFound(e, 'Evidence');
  });
  return c.json({ evidenceId: row.id, uploadUrl: await deps.evidence.uploadUrl(key, input.contentType, input.sizeBytes) }, 201);
});

cargoRoutes.get('/evidence/:id/url', async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const deps = c.get('deps');
  if (!deps.evidence) throw new AppError('NOT_FOUND', 'Evidence storage is not configured');
  const key = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [e] = await tx.select().from(schema.evidenceFile).where(eq(schema.evidenceFile.id, id));
    const file = assertFound(e, 'Evidence');
    await tripFor(tx, p, file.tripId, 'read');
    return file.s3Key;
  });
  return c.json({ url: await deps.evidence.downloadUrl(key) });
});

// ------------------------------------------------------------------ loading
cargoRoutes.post('/trips/:id/loading', requirePermission('cargo:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const tripId = idParam(c);
  const input = await parseBody(c, loadingSchema);
  const result = await onceOnly(() => withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const trip = await tripFor(tx, p, tripId, 'write');
    const dup = await existingEvent(tx, input.idempotencyKey);
    if (dup) return { event: dup, replay: true };
    // Multi-stop trips load again at later pickups, so loading is allowed until unloading ends.
    if (!['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING'].includes(trip.status)) {
      throw new AppError('CONFLICT', 'Loading is recorded once the truck has arrived at a pickup');
    }
    await assertStop(tx, tripId, input.stopId, ['PICKUP', 'WAYPOINT'], 'pickup');
    const items = await tx.select().from(schema.tripItem).where(eq(schema.tripItem.tripId, tripId));
    for (const l of input.lines) {
      const item = items.find((i) => i.id === l.tripItemId);
      if (!item) throw new AppError('VALIDATION', 'An item does not belong to this trip');
      if (input.stopId && item.pickupStopId && item.pickupStopId !== input.stopId) {
        throw new AppError('VALIDATION', `${item.description} is picked up at a different stop`);
      }
    }
    const [driver] = await tx.select({ userId: schema.tripCrew.userId }).from(schema.tripCrew).where(and(eq(schema.tripCrew.tripId, tripId), eq(schema.tripCrew.crewRole, 'DRIVER')));
    const [ev] = await tx
      .insert(schema.cargoEvent)
      .values({ tenantId, tripId, stopId: input.stopId, kind: 'LOADING', idempotencyKey: input.idempotencyKey, recordedBy: p.userId, lat: input.lat, lng: input.lng, remarks: input.remarks, driverAcknowledgedBy: driver?.userId ?? p.userId })
      .returning();
    const event = assertFound(ev, 'Loading');
    await tx.insert(schema.cargoEventLine).values(
      input.lines.map((l) => ({ tenantId, eventId: event.id, tripItemId: l.tripItemId, qtyGood: l.qtyGood, qtyDamaged: l.qtyDamaged, qtyRejected: 0, conditionNote: l.conditionNote })),
    );
    await linkEvidence(tx, tenantId, tripId, event.id, input.evidenceIds);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'cargo.loaded', entity: 'trip', entityId: tripId, after: { eventId: event.id, lines: input.lines } });
    return { event, replay: false };
  }));
  return c.json(result.event, result.replay ? 200 : 201);
});

// ------------------------------------------------------------------ unloading + discrepancies + POD
cargoRoutes.post('/trips/:id/unloading', requirePermission('cargo:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const tripId = idParam(c);
  const input = await parseBody(c, unloadingSchema);
  const result = await onceOnly(() => withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const trip = await tripFor(tx, p, tripId, 'write');
    const dup = await existingEvent(tx, input.idempotencyKey);
    if (dup) return { event: dup, discrepancies: [], replay: true };
    // Intermediate drops happen while the trip is still on the road.
    if (!['IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED'].includes(trip.status)) {
      throw new AppError('CONFLICT', 'Deliveries are recorded once the truck is on its way to the drops');
    }
    await assertStop(tx, tripId, input.stopId, ['DELIVERY', 'WAYPOINT'], 'delivery');
    const items = await tx.select().from(schema.tripItem).where(eq(schema.tripItem.tripId, tripId));
    const before = await itemLedger(tx, tripId);
    for (const l of input.lines) {
      if (!items.some((i) => i.id === l.tripItemId)) throw new AppError('VALIDATION', 'An item does not belong to this trip');
      if (!before(l.tripItemId).hasLoading) throw new AppError('VALIDATION', 'Record the loading of every item before delivering it');
    }
    const [ev] = await tx
      .insert(schema.cargoEvent)
      .values({ tenantId, tripId, stopId: input.stopId, kind: 'UNLOADING', idempotencyKey: input.idempotencyKey, recordedBy: p.userId, lat: input.lat, lng: input.lng, remarks: input.remarks, recipientName: input.recipientName, recipientPhone: input.recipientPhone })
      .returning();
    const event = assertFound(ev, 'Unloading');
    await tx.insert(schema.cargoEventLine).values(
      input.lines.map((l) => ({ tenantId, eventId: event.id, tripItemId: l.tripItemId, qtyGood: l.qtyGood, qtyDamaged: l.qtyDamaged, qtyRejected: l.qtyRejected, conditionNote: l.conditionNote })),
    );
    await linkEvidence(tx, tenantId, tripId, event.id, input.evidenceIds);

    const found = [];
    const after = await itemLedger(tx, tripId);
    for (const l of input.lines) {
      const item = items.find((i) => i.id === l.tripItemId)!;
      const ledger = after(item.id);
      const d = reconcileItem({
        loaded: ledger.loaded,
        deliveredSoFar: ledger.deliveries,
        current: { good: l.qtyGood, damaged: l.qtyDamaged, rejected: l.qtyRejected },
        // An item's deliveries are complete at its own delivery stop; otherwise at the end of the trip.
        deliveryComplete: Boolean(item.stopId && input.stopId && item.stopId === input.stopId),
        alreadyReported: ledger.alreadyReported,
      });
      found.push(...(await openCases(tx, tenantId, tripId, item, event.id, d)));
    }
    await tx.insert(schema.proofOfDelivery).values({ tenantId, tripId, unloadingEventId: event.id, status: found.length ? 'DISPUTED' : 'PENDING' });
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'cargo.unloaded',
      entity: 'trip',
      entityId: tripId,
      after: { eventId: event.id, recipient: input.recipientName, lines: input.lines, discrepancies: found.map((f) => ({ kind: f.kind, quantity: f.quantity })) },
    });
    return { event, discrepancies: found, replay: false };
  }));
  return c.json(result, result.replay ? 200 : 201);
});

/** A manager accepts (or disputes) the delivery evidence. When every delivery is verified the trip moves to POD verified. */
cargoRoutes.post('/pods/:id/decision', requirePermission('pod:verify'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, podDecisionSchema);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [pod] = await tx.select().from(schema.proofOfDelivery).where(eq(schema.proofOfDelivery.id, id)).for('update');
    const current = assertFound(pod, 'Proof of delivery');
    if (current.status === 'VERIFIED') throw new AppError('CONFLICT', 'This delivery is already verified');
    if (input.decision === 'VERIFIED') {
      const open = await tx
        .select({ id: schema.discrepancyCase.id })
        .from(schema.discrepancyCase)
        .where(and(eq(schema.discrepancyCase.eventId, current.unloadingEventId), inArray(schema.discrepancyCase.status, ['OPEN', 'INVESTIGATING'])));
      if (open.length) throw new AppError('CONFLICT', `Resolve the ${open.length} open discrepancy case${open.length === 1 ? '' : 's'} first`);
    }
    await tx.update(schema.proofOfDelivery).set({ status: input.decision, verifiedBy: p.userId, verifiedAt: new Date(), note: input.note }).where(eq(schema.proofOfDelivery.id, id));
    let tripVerified = false;
    if (input.decision === 'VERIFIED') {
      const [trip] = await tx.select().from(schema.trip).where(eq(schema.trip.id, current.tripId)).for('update');
      const pending = await tx
        .select({ id: schema.proofOfDelivery.id })
        .from(schema.proofOfDelivery)
        .where(and(eq(schema.proofOfDelivery.tripId, current.tripId), sql`${schema.proofOfDelivery.status} <> 'VERIFIED'`, sql`${schema.proofOfDelivery.id} <> ${id}`));
      const openOnTrip = await tx
        .select({ id: schema.discrepancyCase.id })
        .from(schema.discrepancyCase)
        .where(and(eq(schema.discrepancyCase.tripId, current.tripId), inArray(schema.discrepancyCase.status, ['OPEN', 'INVESTIGATING'])));
      if (trip && trip.status === 'UNLOADED' && !pending.length && !openOnTrip.length) {
        await tx.update(schema.trip).set({ status: 'POD_VERIFIED', version: trip.version + 1, updatedAt: new Date() }).where(eq(schema.trip.id, trip.id));
        await tx.insert(schema.tripStatusHistory).values({ tenantId, tripId: trip.id, fromStatus: 'UNLOADED', toStatus: 'POD_VERIFIED', actorUserId: p.userId, note: 'Proof of delivery verified' });
        tripVerified = true;
      }
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: `pod.${input.decision.toLowerCase()}`, entity: 'proof_of_delivery', entityId: id, after: { note: input.note ?? null, tripVerified } });
    return { status: input.decision, tripVerified };
  });
  return c.json(result);
});

// ------------------------------------------------------------------ discrepancy investigations
cargoRoutes.get('/discrepancies', async (c) => {
  const p = c.get('principal');
  if (!p.permissions.has('pod:verify') && !p.permissions.has('trip:read')) throw new AppError('FORBIDDEN', 'Missing permission pod:verify');
  const status = c.req.query('status');
  if (status && !(DISCREPANCY_STATUSES as readonly string[]).includes(status)) throw new AppError('VALIDATION', 'Unknown status');
  const items = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx
      .select({
        id: schema.discrepancyCase.id,
        kind: schema.discrepancyCase.kind,
        quantity: schema.discrepancyCase.quantity,
        valueEstimate: schema.discrepancyCase.valueEstimate,
        status: schema.discrepancyCase.status,
        createdAt: schema.discrepancyCase.createdAt,
        version: schema.discrepancyCase.version,
        tripId: schema.trip.id,
        tripNo: schema.trip.tripNo,
        item: schema.tripItem.description,
        uom: schema.tripItem.uom,
      })
      .from(schema.discrepancyCase)
      .innerJoin(schema.trip, and(eq(schema.trip.id, schema.discrepancyCase.tripId), eq(schema.trip.tenantId, schema.discrepancyCase.tenantId)))
      .innerJoin(schema.tripItem, and(eq(schema.tripItem.id, schema.discrepancyCase.tripItemId), eq(schema.tripItem.tenantId, schema.discrepancyCase.tenantId)))
      .where(status ? eq(schema.discrepancyCase.status, status) : undefined)
      .orderBy(desc(schema.discrepancyCase.createdAt))
      .limit(300),
  );
  return c.json({ items });
});

cargoRoutes.get('/discrepancies/:id', requirePermission('pod:verify'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [cs] = await tx.select().from(schema.discrepancyCase).where(eq(schema.discrepancyCase.id, id));
    const notes = await tx.select().from(schema.discrepancyNote).where(eq(schema.discrepancyNote.caseId, id)).orderBy(asc(schema.discrepancyNote.id));
    return { ...assertFound(cs, 'Case'), notes };
  });
  return c.json(result);
});

cargoRoutes.patch('/discrepancies/:id', requirePermission('pod:verify'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, discrepancyUpdateSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [cs] = await tx.select().from(schema.discrepancyCase).where(eq(schema.discrepancyCase.id, id)).for('update');
    const current = assertFound(cs, 'Case');
    if (current.version !== input.version) throw new AppError('CONFLICT', 'This case was changed by someone else; reload and try again');
    if (current.status === 'RESOLVED' || current.status === 'WRITTEN_OFF') throw new AppError('CONFLICT', 'This case is closed');
    const closing = input.status === 'RESOLVED' || input.status === 'WRITTEN_OFF';
    const [updated] = await tx
      .update(schema.discrepancyCase)
      .set({
        ...(input.status ? { status: input.status } : {}),
        ...(input.ownerUserId ? { ownerUserId: input.ownerUserId } : {}),
        ...(closing ? { resolution: input.resolution, resolvedAt: new Date(), resolvedBy: p.userId } : {}),
        version: current.version + 1,
      })
      .where(eq(schema.discrepancyCase.id, id))
      .returning();
    await tx.insert(schema.discrepancyNote).values({ tenantId, caseId: id, authorId: p.userId, note: input.note, statusTo: input.status });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'discrepancy.updated', entity: 'discrepancy_case', entityId: id, before: { status: current.status }, after: input });
    return updated;
  });
  return c.json(row);
});
