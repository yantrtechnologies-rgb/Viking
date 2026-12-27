/**
 * Fuel from the tracker: the tank level over time, fills, sudden drops and consumption for one
 * truck. For review only: it does not change any fuel entry or expense.
 */
import { and, eq, gte, lte } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, FUEL_MAX_HOURS, analyseFuel, matchFills, summariseJourney } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam } from '../http.js';
import { requireFeature, requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const fuelSensorRoutes = new Hono<AppEnv>();

const query = z.object({ hours: z.coerce.number().int().min(1).max(FUEL_MAX_HOURS).default(72) });

fuelSensorRoutes.get('/vehicles/:id/fuel-sensor', requirePermission('tracking:history'), requireFeature('FUEL_SENSOR'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const vehicleId = idParam(c);
  const deps = c.get('deps');
  if (!deps.tracking) throw new AppError('NOT_FOUND', 'Tracking is not configured');
  const q = query.safeParse(c.req.query());
  if (!q.success) throw new AppError('VALIDATION', 'Choose a period of up to 7 days');
  const to = new Date();
  const from = new Date(to.getTime() - q.data.hours * 3_600_000);
  // Recorded fuel entries are money: only those who may see expenses get the comparison.
  const seesEntries = p.permissions.has('expense:read');

  const found = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [v] = await tx
      .select({ id: schema.vehicle.id, registrationNo: schema.vehicle.registrationNo, fuelTankLitres: schema.vehicle.fuelTankLitres, expectedKmpl: schema.vehicle.expectedKmpl })
      .from(schema.vehicle)
      .where(eq(schema.vehicle.id, vehicleId));
    const vehicle = assertFound(v, 'Truck');
    const entries = seesEntries
      ? await tx
          .select({ id: schema.fuelEntry.id, filledAt: schema.fuelEntry.filledAt, litres: schema.fuelEntry.litres, stationName: schema.fuelEntry.stationName })
          .from(schema.fuelEntry)
          .where(and(eq(schema.fuelEntry.vehicleId, vehicleId), gte(schema.fuelEntry.filledAt, from), lte(schema.fuelEntry.filledAt, to)))
      : [];
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'tracking.history_viewed', entity: 'vehicle', entityId: vehicleId, after: { what: 'fuel', hours: q.data.hours } });
    return { vehicle, entries };
  });

  const points = await deps.tracking.trail(tenantId, vehicleId, from.toISOString(), to.toISOString());
  const report = analyseFuel(points, found.vehicle.fuelTankLitres, summariseJourney(points).distanceKm);
  const stations = new Map(found.entries.map((e) => [e.id, e.stationName]));
  // Litres can only be compared with litres.
  const compared = seesEntries && report.hasData && report.unit === 'LITRES' ? matchFills(report.fills, found.entries.map((e) => ({ id: e.id, filledAt: e.filledAt.toISOString(), litres: e.litres }))) : null;

  return c.json({
    vehicle: found.vehicle,
    window: { from: from.toISOString(), to: to.toISOString(), hours: q.data.hours },
    ...report,
    fills: compared ? compared.fills.map((f) => ({ ...f, entry: f.entry ? { ...f.entry, stationName: stations.get(f.entry.id) ?? null } : null })) : report.fills.map((f) => ({ ...f, entry: undefined })),
    /** Fuel entries recorded in the period that the tank readings do not show. Null when not compared. */
    unmatchedEntries: compared ? compared.unmatchedEntries.map((e) => ({ ...e, stationName: stations.get(e.id) ?? null })) : null,
    /** How this truck's mileage compares with what is expected of it. */
    expectedKmpl: found.vehicle.expectedKmpl,
  });
});
