import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, MAX_ROUTE_POINTS, plannedRouteSchema, plannedRouteUpdateSchema, simplifyLine, type LngLat } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

/**
 * Planned routes: saved roads between two places, and which one a trip should follow.
 * The route itself is planned in the browser through the place and route search (geo.ts);
 * this stores the one the company picked.
 */
export const plannedRouteRoutes = new Hono<AppEnv>();

plannedRouteRoutes.use('/planned-routes/*', async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});
plannedRouteRoutes.use('/planned-routes', async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});

type Row = typeof schema.plannedRoute.$inferSelect;
const view = (r: Row, withLine = true) => ({
  id: r.id,
  name: r.name,
  from: { name: r.fromName, position: [r.fromLng, r.fromLat] as LngLat },
  to: { name: r.toName, position: [r.toLng, r.toLat] as LngLat },
  via: r.via,
  distanceKm: r.distanceKm,
  durationMinutes: r.durationMinutes,
  roadLabel: r.roadLabel,
  corridorMetres: r.corridorMetres,
  active: r.active,
  createdAt: r.createdAt,
  version: r.version,
  ...(withLine ? { line: r.line } : {}),
});

plannedRouteRoutes.get('/planned-routes', requirePermission('vehicle:read'), async (c) => {
  const p = c.get('principal');
  const all = c.req.query('include') === 'archived';
  const rows = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx.select().from(schema.plannedRoute).where(all ? undefined : eq(schema.plannedRoute.active, true)).orderBy(asc(schema.plannedRoute.name)),
  );
  return c.json({ items: rows.map((r) => view(r, c.req.query('line') !== 'none')) });
});

plannedRouteRoutes.get('/planned-routes/:id', requirePermission('vehicle:read'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => (await tx.select().from(schema.plannedRoute).where(eq(schema.plannedRoute.id, id)))[0]);
  return c.json(view(assertFound(row, 'Route')));
});

plannedRouteRoutes.post('/planned-routes', requirePermission('geofence:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, plannedRouteSchema);
  // Keep only the points the corridor check needs; a long highway route has thousands.
  let line = simplifyLine(input.line);
  for (let tol = 50; line.length > MAX_ROUTE_POINTS / 2 && tol <= 400; tol *= 2) line = simplifyLine(input.line, tol);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [r] = await tx
      .insert(schema.plannedRoute)
      .values({
        tenantId,
        name: input.name,
        fromName: input.from.name,
        fromLng: input.from.position[0],
        fromLat: input.from.position[1],
        toName: input.to.name,
        toLng: input.to.position[0],
        toLat: input.to.position[1],
        via: input.via,
        line,
        distanceKm: Math.round(input.distanceKm * 10) / 10,
        durationMinutes: input.durationMinutes,
        roadLabel: input.roadLabel ?? null,
        corridorMetres: input.corridorMetres,
        createdBy: p.userId,
      })
      .returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'planned_route.created', entity: 'planned_route', entityId: r!.id, after: { name: input.name, from: input.from.name, to: input.to.name, distanceKm: input.distanceKm, corridorMetres: input.corridorMetres, points: line.length } });
    return r!;
  });
  return c.json(view(row), 201);
});

plannedRouteRoutes.put('/planned-routes/:id', requirePermission('geofence:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { version, ...input } = await parseBody(c, plannedRouteUpdateSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [before] = await tx.select().from(schema.plannedRoute).where(eq(schema.plannedRoute.id, id));
    assertFound(before, 'Route');
    const [r] = await tx
      .update(schema.plannedRoute)
      .set({ ...input, version: version + 1, updatedAt: new Date() })
      .where(and(eq(schema.plannedRoute.id, id), eq(schema.plannedRoute.version, version)))
      .returning();
    if (!r) throw new AppError('CONFLICT', 'This route was changed by someone else; reload and try again');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'planned_route.updated', entity: 'planned_route', entityId: id, before: { name: before!.name, corridorMetres: before!.corridorMetres }, after: input });
    return r;
  });
  return c.json(view(row));
});

plannedRouteRoutes.post('/planned-routes/:id/active', requirePermission('geofence:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { active } = await parseBody(c, z.object({ active: z.boolean() }));
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [r] = await tx.update(schema.plannedRoute).set({ active, updatedAt: new Date() }).where(eq(schema.plannedRoute.id, id)).returning();
    const updated = assertFound(r, 'Route');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: active ? 'planned_route.restored' : 'planned_route.archived', entity: 'planned_route', entityId: id });
    return updated;
  });
  return c.json(view(row, false));
});

/** Trips that have finished can no longer change the route they were meant to follow. */
const ROUTE_LOCKED = new Set(['UNLOADED', 'POD_VERIFIED', 'INVOICED', 'PAID', 'CLOSED', 'CANCELLED']);

plannedRouteRoutes.post('/trips/:id/route', requirePermission('trip:write'), async (c) => {
  const p = c.get('principal');
  if (p.fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { plannedRouteId } = await parseBody(c, z.object({ plannedRouteId: z.uuid().nullable() }));
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [trip] = await tx.select({ id: schema.trip.id, status: schema.trip.status, plannedRouteId: schema.trip.plannedRouteId }).from(schema.trip).where(eq(schema.trip.id, id));
    assertFound(trip, 'Trip');
    if (ROUTE_LOCKED.has(trip!.status)) throw new AppError('CONFLICT', 'The goods are already delivered; the route can no longer be changed');
    let route: Row | undefined;
    if (plannedRouteId) {
      [route] = await tx.select().from(schema.plannedRoute).where(eq(schema.plannedRoute.id, plannedRouteId));
      if (!route) throw new AppError('VALIDATION', 'Route not found', [{ path: 'plannedRouteId', message: 'Pick one of your saved routes' }]);
      if (!route.active) throw new AppError('VALIDATION', 'This route is archived', [{ path: 'plannedRouteId', message: 'Restore the route first, or pick another' }]);
    }
    await tx.update(schema.trip).set({ plannedRouteId, updatedAt: new Date() }).where(eq(schema.trip.id, id));
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'trip.route_set', entity: 'trip', entityId: id, before: { plannedRouteId: trip!.plannedRouteId }, after: { plannedRouteId, route: route?.name ?? null } });
    return { plannedRouteId, route: route ? view(route) : null };
  });
  return c.json(out);
});

plannedRouteRoutes.get('/trips/:id/route', requirePermission('trip:read'), async (c) => {
  const p = c.get('principal');
  if (p.fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  const id = idParam(c);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [trip] = await tx.select({ plannedRouteId: schema.trip.plannedRouteId, status: schema.trip.status }).from(schema.trip).where(eq(schema.trip.id, id));
    assertFound(trip, 'Trip');
    const [route] = trip!.plannedRouteId ? await tx.select().from(schema.plannedRoute).where(eq(schema.plannedRoute.id, trip!.plannedRouteId)) : [];
    return { plannedRouteId: trip!.plannedRouteId, locked: ROUTE_LOCKED.has(trip!.status), route: route ? view(route) : null };
  });
  return c.json(out);
});
