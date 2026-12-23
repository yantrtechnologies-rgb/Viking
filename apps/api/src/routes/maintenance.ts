import { and, asc, desc, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  compareDue,
  downtimeDays,
  maintenanceCancelSchema,
  maintenanceCloseSchema,
  maintenanceJobSchema,
  maintenanceScheduleSchema,
  serviceDue,
} from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { todayIst } from '../ledger.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

/** Service schedules, workshop visits and the fleet maintenance board. */
export const maintenanceRoutes = new Hono<AppEnv>();

// Maintenance is the operating company's own record; leased trucks' owners do not see it.
const noVendors = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});
maintenanceRoutes.use('/maintenance/*', noVendors);

type Schedule = typeof schema.maintenanceSchedule.$inferSelect;
type Job = typeof schema.maintenanceJob.$inferSelect;

const withDue = (s: Schedule, odometerKm: number, today: string) => ({ ...s, due: serviceDue(s, odometerKm, today) });
const jobView = (j: Job) => ({
  ...j,
  totalCost: Math.round((j.partsCost + j.labourCost) * 100) / 100,
  downtimeDays: j.offRoad && j.status !== 'CANCELLED' ? downtimeDays(j.openedOn, j.closedOn ?? todayIst()) : 0,
});

async function lockVehicle(tx: Tx, id: string) {
  const [v] = await tx.select().from(schema.vehicle).where(eq(schema.vehicle.id, id)).for('update');
  return assertFound(v, 'Vehicle');
}

/** Puts a truck back on the road once its last off-road visit is closed or cancelled. */
async function releaseIfFree(tx: Tx, vehicleId: string) {
  const [still] = await tx
    .select({ id: schema.maintenanceJob.id })
    .from(schema.maintenanceJob)
    .where(and(eq(schema.maintenanceJob.vehicleId, vehicleId), eq(schema.maintenanceJob.status, 'OPEN'), eq(schema.maintenanceJob.offRoad, true)))
    .limit(1);
  if (still) return;
  await tx
    .update(schema.vehicle)
    .set({ status: 'AVAILABLE', updatedAt: new Date(), version: sql`${schema.vehicle.version} + 1` })
    .where(and(eq(schema.vehicle.id, vehicleId), inArray(schema.vehicle.status, ['UNDER_MAINTENANCE', 'BREAKDOWN'])));
}

// ------------------------------------------------------------------ board
maintenanceRoutes.get('/maintenance/board', requirePermission('vehicle:read'), async (c) => {
  const p = c.get('principal');
  const today = todayIst();
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const vehicles = await tx
      .select({ id: schema.vehicle.id, registrationNo: schema.vehicle.registrationNo, vehicleType: schema.vehicle.vehicleType, status: schema.vehicle.status, odometerKm: schema.vehicle.odometerKm })
      .from(schema.vehicle)
      .where(ne(schema.vehicle.status, 'INACTIVE'))
      .orderBy(asc(schema.vehicle.registrationNo));
    const schedules = await tx.select().from(schema.maintenanceSchedule);
    const open = await tx.select().from(schema.maintenanceJob).where(eq(schema.maintenanceJob.status, 'OPEN')).orderBy(asc(schema.maintenanceJob.openedOn));
    const monthStart = `${today.slice(0, 7)}-01`;
    const [spent] = await tx
      .select({ total: sql<number>`coalesce(sum(${schema.maintenanceJob.partsCost} + ${schema.maintenanceJob.labourCost}), 0)::float8` })
      .from(schema.maintenanceJob)
      .where(and(eq(schema.maintenanceJob.status, 'CLOSED'), gte(schema.maintenanceJob.closedOn, monthStart)));

    const items = vehicles.map((v) => {
      const services = schedules
        .filter((s) => s.vehicleId === v.id)
        .map((s) => withDue(s, v.odometerKm, today))
        .sort((a, b) => compareDue(a.due, b.due));
      const jobs = open.filter((j) => j.vehicleId === v.id).map(jobView);
      return { ...v, services, next: services[0] ?? null, openJobs: jobs };
    });
    const due = (state: string) => items.filter((i) => i.services.some((s) => s.due.state === state)).length;
    return {
      today,
      summary: {
        overdue: due('OVERDUE'),
        dueSoon: items.filter((i) => !i.services.some((s) => s.due.state === 'OVERDUE') && i.services.some((s) => s.due.state === 'DUE_SOON')).length,
        inWorkshop: items.filter((i) => i.openJobs.some((j) => j.offRoad)).length,
        noSchedule: items.filter((i) => !i.services.length).length,
        spentThisMonth: Math.round((spent?.total ?? 0) * 100) / 100,
      },
      items,
    };
  });
  return c.json(out);
});

// ------------------------------------------------------------------ one truck
maintenanceRoutes.get('/maintenance/vehicles/:id', requirePermission('vehicle:read'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const today = todayIst();
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [v] = await tx.select().from(schema.vehicle).where(eq(schema.vehicle.id, id));
    const vehicle = assertFound(v, 'Vehicle');
    const schedules = (await tx.select().from(schema.maintenanceSchedule).where(eq(schema.maintenanceSchedule.vehicleId, id)))
      .map((s) => withDue(s, vehicle.odometerKm, today))
      .sort((a, b) => compareDue(a.due, b.due));
    const jobs = (await tx.select().from(schema.maintenanceJob).where(eq(schema.maintenanceJob.vehicleId, id)).orderBy(desc(schema.maintenanceJob.openedOn), desc(schema.maintenanceJob.createdAt))).map(jobView);
    const yearAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
    const lastYear = jobs.filter((j) => j.status !== 'CANCELLED' && j.openedOn >= yearAgo);
    return {
      vehicleId: id,
      odometerKm: vehicle.odometerKm,
      schedules,
      jobs,
      lastYear: {
        cost: Math.round(lastYear.filter((j) => j.status === 'CLOSED').reduce((s, j) => s + j.totalCost, 0) * 100) / 100,
        downtimeDays: lastYear.reduce((s, j) => s + j.downtimeDays, 0),
        visits: lastYear.length,
      },
    };
  });
  return c.json(out);
});

// ------------------------------------------------------------------ schedules
maintenanceRoutes.put('/maintenance/vehicles/:id/schedules', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const vehicleId = idParam(c);
  const input = await parseBody(c, maintenanceScheduleSchema);
  if (input.lastDoneOn && input.lastDoneOn > todayIst()) throw new AppError('VALIDATION', 'The last service date cannot be in the future', [{ path: 'lastDoneOn', message: 'Cannot be in the future' }]);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const vehicle = await lockVehicle(tx, vehicleId);
    if (input.lastDoneKm != null && input.lastDoneKm > vehicle.odometerKm) {
      // The odometer only moves forward: a later reading brings the truck's figure up to date.
      await tx.update(schema.vehicle).set({ odometerKm: input.lastDoneKm, updatedAt: new Date() }).where(eq(schema.vehicle.id, vehicleId));
    }
    const values = {
      everyKm: input.everyKm ?? null,
      everyDays: input.everyDays ?? null,
      lastDoneOn: input.lastDoneOn ?? null,
      lastDoneKm: input.lastDoneKm ?? null,
      updatedBy: p.userId,
      updatedAt: new Date(),
    };
    const [saved] = await tx
      .insert(schema.maintenanceSchedule)
      .values({ tenantId, vehicleId, kind: input.kind, ...values })
      .onConflictDoUpdate({ target: [schema.maintenanceSchedule.tenantId, schema.maintenanceSchedule.vehicleId, schema.maintenanceSchedule.kind], set: values })
      .returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'maintenance.schedule_set', entity: 'maintenance_schedule', entityId: saved!.id, after: { vehicleId, ...input } });
    return withDue(saved!, Math.max(vehicle.odometerKm, input.lastDoneKm ?? 0), todayIst());
  });
  return c.json(row);
});

maintenanceRoutes.delete('/maintenance/schedules/:id', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [gone] = await tx.delete(schema.maintenanceSchedule).where(eq(schema.maintenanceSchedule.id, id)).returning();
    assertFound(gone, 'Service schedule');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'maintenance.schedule_removed', entity: 'maintenance_schedule', entityId: id, before: gone });
  });
  return c.body(null, 204);
});

// ------------------------------------------------------------------ workshop visits
maintenanceRoutes.get('/maintenance/jobs', requirePermission('vehicle:read'), async (c) => {
  const p = c.get('principal');
  const status = c.req.query('status');
  if (status && !['OPEN', 'CLOSED', 'CANCELLED'].includes(status)) throw new AppError('VALIDATION', 'Unknown status');
  const items = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx
      .select({ job: schema.maintenanceJob, registrationNo: schema.vehicle.registrationNo })
      .from(schema.maintenanceJob)
      .innerJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.maintenanceJob.vehicleId), eq(schema.vehicle.tenantId, schema.maintenanceJob.tenantId)))
      .where(status ? eq(schema.maintenanceJob.status, status) : undefined)
      .orderBy(desc(schema.maintenanceJob.openedOn), desc(schema.maintenanceJob.createdAt))
      .limit(500),
  );
  return c.json({ items: items.map((r) => ({ ...jobView(r.job), registrationNo: r.registrationNo })) });
});

maintenanceRoutes.post('/maintenance/jobs', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, maintenanceJobSchema);
  if (input.openedOn > todayIst()) throw new AppError('VALIDATION', 'The date cannot be in the future', [{ path: 'openedOn', message: 'Cannot be in the future' }]);
  const job = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const vehicle = await lockVehicle(tx, input.vehicleId);
    if (vehicle.status === 'INACTIVE') throw new AppError('CONFLICT', `${vehicle.registrationNo} is deactivated`);
    if (input.offRoad && !['AVAILABLE', 'UNDER_MAINTENANCE', 'BREAKDOWN'].includes(vehicle.status)) {
      throw new AppError('CONFLICT', `${vehicle.registrationNo} is on a trip; finish or reassign the trip before sending it to the workshop`);
    }
    const [j] = await tx
      .insert(schema.maintenanceJob)
      .values({ tenantId, ...input, workshop: input.workshop || null, odometerKm: input.odometerKm ?? null, openedBy: p.userId })
      .returning();
    if (input.offRoad) {
      await tx
        .update(schema.vehicle)
        .set({
          status: 'UNDER_MAINTENANCE',
          odometerKm: sql`greatest(${schema.vehicle.odometerKm}, ${input.odometerKm ?? 0})`,
          updatedAt: new Date(),
          version: sql`${schema.vehicle.version} + 1`,
        })
        .where(eq(schema.vehicle.id, vehicle.id));
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'maintenance.job_opened', entity: 'maintenance_job', entityId: j!.id, after: input });
    return jobView(j!);
  });
  return c.json(job, 201);
});

maintenanceRoutes.post('/maintenance/jobs/:id/close', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, maintenanceCloseSchema);
  if (input.closedOn > todayIst()) throw new AppError('VALIDATION', 'The date cannot be in the future', [{ path: 'closedOn', message: 'Cannot be in the future' }]);
  const job = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [found] = await tx.select().from(schema.maintenanceJob).where(eq(schema.maintenanceJob.id, id)).for('update');
    const before = assertFound(found, 'Workshop visit');
    if (before.status !== 'OPEN') throw new AppError('CONFLICT', `This workshop visit is already ${before.status.toLowerCase()}`);
    if (input.closedOn < before.openedOn) throw new AppError('VALIDATION', 'The truck cannot come back before it went in', [{ path: 'closedOn', message: 'Before the date it went in' }]);
    const vehicle = await lockVehicle(tx, before.vehicleId);
    const reading = input.odometerKm ?? before.odometerKm;
    if (reading != null && before.odometerKm != null && reading < before.odometerKm) {
      throw new AppError('VALIDATION', 'The odometer cannot go back', [{ path: 'odometerKm', message: `Below ${before.odometerKm} km recorded when it went in` }]);
    }
    const [j] = await tx
      .update(schema.maintenanceJob)
      .set({ status: 'CLOSED', closedOn: input.closedOn, closedBy: p.userId, partsCost: input.partsCost, labourCost: input.labourCost, billNo: input.billNo || null, note: input.note || null, odometerKm: reading })
      .where(eq(schema.maintenanceJob.id, id))
      .returning();
    if (reading != null && reading > vehicle.odometerKm) {
      await tx.update(schema.vehicle).set({ odometerKm: reading, updatedAt: new Date() }).where(eq(schema.vehicle.id, vehicle.id));
    }
    // The service it covers starts its next interval from today.
    await tx
      .update(schema.maintenanceSchedule)
      .set({ lastDoneOn: input.closedOn, lastDoneKm: reading ?? Math.max(vehicle.odometerKm, 0), updatedBy: p.userId, updatedAt: new Date() })
      .where(and(eq(schema.maintenanceSchedule.vehicleId, vehicle.id), eq(schema.maintenanceSchedule.kind, before.kind)));
    if (before.offRoad) await releaseIfFree(tx, vehicle.id);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'maintenance.job_closed', entity: 'maintenance_job', entityId: id, after: input });
    return jobView(j!);
  });
  return c.json(job);
});

maintenanceRoutes.post('/maintenance/jobs/:id/cancel', requirePermission('maintenance:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { reason } = await parseBody(c, maintenanceCancelSchema);
  const job = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [found] = await tx.select().from(schema.maintenanceJob).where(eq(schema.maintenanceJob.id, id)).for('update');
    const before = assertFound(found, 'Workshop visit');
    if (before.status !== 'OPEN') throw new AppError('CONFLICT', `This workshop visit is already ${before.status.toLowerCase()}`);
    await lockVehicle(tx, before.vehicleId);
    const [j] = await tx.update(schema.maintenanceJob).set({ status: 'CANCELLED', cancelReason: reason, closedBy: p.userId }).where(eq(schema.maintenanceJob.id, id)).returning();
    if (before.offRoad) await releaseIfFree(tx, before.vehicleId);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'maintenance.job_cancelled', entity: 'maintenance_job', entityId: id, after: { reason } });
    return jobView(j!);
  });
  return c.json(job);
});
