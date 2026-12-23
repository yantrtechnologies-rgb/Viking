import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, POSITION_MAX_AGE_MS, SHARE_POSITION_STAGES, publicStage, trackingLinkSchema, type TripStatus } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
/** 24 random bytes, 32 URL-safe characters: not guessable, short enough for a WhatsApp message. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

const noVendors = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});

// ------------------------------------------------------------------ office side (signed in)
export const trackingLinkRoutes = new Hono<AppEnv>();

trackingLinkRoutes.post('/trips/:id/tracking-links', requirePermission('trip:write'), noVendors, async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const tripId = idParam(c);
  const { expiresInDays } = await parseBody(c, trackingLinkSchema);
  const token = randomBytes(24).toString('base64url');
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [t] = await tx.select({ id: schema.trip.id, status: schema.trip.status, tripNo: schema.trip.tripNo }).from(schema.trip).where(eq(schema.trip.id, tripId));
    const trip = assertFound(t, 'Trip');
    if (trip.status === 'CANCELLED') throw new AppError('CONFLICT', 'This trip is cancelled; there is nothing to track');
    const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000);
    const [link] = await tx.insert(schema.trackingLink).values({ tenantId, tripId, tokenHash: hashToken(token), expiresAt, createdBy: p.userId }).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'tracking_link.created', entity: 'tracking_link', entityId: link!.id, after: { tripId, expiresAt } });
    return { id: link!.id, tripNo: trip.tripNo, expiresAt: link!.expiresAt, token };
  });
  // The token is shown once, here; only its hash is kept.
  return c.json(out, 201);
});

trackingLinkRoutes.get('/trips/:id/tracking-links', requirePermission('trip:read'), noVendors, async (c) => {
  const p = c.get('principal');
  const tripId = idParam(c);
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [t] = await tx.select({ id: schema.trip.id }).from(schema.trip).where(eq(schema.trip.id, tripId));
    assertFound(t, 'Trip');
    return tx
      .select({
        id: schema.trackingLink.id,
        createdAt: schema.trackingLink.createdAt,
        expiresAt: schema.trackingLink.expiresAt,
        revokedAt: schema.trackingLink.revokedAt,
        viewCount: schema.trackingLink.viewCount,
        lastViewedAt: schema.trackingLink.lastViewedAt,
        createdByName: schema.appUser.fullName,
      })
      .from(schema.trackingLink)
      .leftJoin(schema.appUser, and(eq(schema.appUser.id, schema.trackingLink.createdBy), eq(schema.appUser.tenantId, schema.trackingLink.tenantId)))
      .where(eq(schema.trackingLink.tripId, tripId))
      .orderBy(desc(schema.trackingLink.createdAt));
  });
  const now = Date.now();
  return c.json({ items: items.map((l) => ({ ...l, active: !l.revokedAt && l.expiresAt.getTime() > now })) });
});

trackingLinkRoutes.post('/tracking-links/:id/revoke', requirePermission('trip:write'), noVendors, async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [found] = await tx.select().from(schema.trackingLink).where(eq(schema.trackingLink.id, id)).for('update');
    const link = assertFound(found, 'Tracking link');
    if (link.revokedAt) throw new AppError('CONFLICT', 'This link was already withdrawn');
    const [saved] = await tx.update(schema.trackingLink).set({ revokedAt: new Date(), revokedBy: p.userId }).where(eq(schema.trackingLink.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'tracking_link.revoked', entity: 'tracking_link', entityId: id });
    return { id, revokedAt: saved!.revokedAt };
  });
  return c.json(out);
});

// ------------------------------------------------------------------ customer side (no account)
export const publicRoutes = new Hono<AppEnv>();

const GONE = 'This tracking link has expired or was withdrawn. Ask the transporter for a new one.';

publicRoutes.get('/track/:token', async (c) => {
  const token = c.req.param('token');
  if (!TOKEN_PATTERN.test(token)) throw new AppError('NOT_FOUND', GONE);
  const db = c.get('deps').db;
  const tokenHash = hashToken(token);
  // The token alone says which company it belongs to; nothing else is read without that company's scope.
  const [link] = await withScope(db, { tenantId: null, platformAdmin: true }, (tx) =>
    tx
      .select({ id: schema.trackingLink.id, tenantId: schema.trackingLink.tenantId, tripId: schema.trackingLink.tripId, expiresAt: schema.trackingLink.expiresAt })
      .from(schema.trackingLink)
      .where(and(eq(schema.trackingLink.tokenHash, tokenHash), isNull(schema.trackingLink.revokedAt), gt(schema.trackingLink.expiresAt, new Date()))),
  );
  if (!link) throw new AppError('NOT_FOUND', GONE);

  const view = await withScope(db, { tenantId: link.tenantId }, async (tx) => {
    const [tenant] = await tx.select({ name: schema.tenant.name, status: schema.tenant.status }).from(schema.tenant).where(eq(schema.tenant.id, link.tenantId));
    if (!tenant || tenant.status !== 'ACTIVE') return null;
    const [trip] = await tx.select().from(schema.trip).where(eq(schema.trip.id, link.tripId));
    if (!trip) return null;
    const [vehicle] = trip.vehicleId ? await tx.select({ registrationNo: schema.vehicle.registrationNo }).from(schema.vehicle).where(eq(schema.vehicle.id, trip.vehicleId)) : [];
    const [customer] = trip.customerId ? await tx.select({ name: schema.customer.name }).from(schema.customer).where(eq(schema.customer.id, trip.customerId)) : [];
    const stops = await tx
      .select({ id: schema.tripStop.id, kind: schema.tripStop.kind, name: schema.tripStop.name, plannedAt: schema.tripStop.plannedAt, arrivedAt: schema.tripStop.arrivedAt, departedAt: schema.tripStop.departedAt })
      .from(schema.tripStop)
      .where(eq(schema.tripStop.tripId, trip.id))
      .orderBy(asc(schema.tripStop.seq));
    const goods = await tx
      .select({ description: schema.tripItem.description, quantity: schema.tripItem.quantity, uom: schema.tripItem.uom, stopId: schema.tripItem.stopId })
      .from(schema.tripItem)
      .where(eq(schema.tripItem.tripId, trip.id));
    const [delivered] = await tx
      .select({ at: sql<Date>`min(${schema.tripStatusHistory.createdAt})` })
      .from(schema.tripStatusHistory)
      .where(and(eq(schema.tripStatusHistory.tripId, trip.id), eq(schema.tripStatusHistory.toStatus, 'UNLOADED')));
    await tx
      .update(schema.trackingLink)
      .set({ viewCount: sql`${schema.trackingLink.viewCount} + 1`, lastViewedAt: new Date() })
      .where(eq(schema.trackingLink.id, link.id));
    return { tenant, trip, vehicle, customer, stops, goods, deliveredAt: delivered?.at ? new Date(delivered.at) : null };
  });
  if (!view) throw new AppError('NOT_FOUND', GONE);

  const stage = publicStage(view.trip.status as TripStatus);
  let position: { lat: number; lng: number; at: string; speedKmph: number | null } | null = null;
  const tracking = c.get('deps').tracking;
  if (tracking && view.trip.vehicleId && SHARE_POSITION_STAGES.includes(stage)) {
    const pos = (await tracking.positions(link.tenantId)).find((x) => x.vehicleId === view.trip.vehicleId);
    if (pos && Date.now() - Date.parse(pos.deviceTs) <= POSITION_MAX_AGE_MS) {
      position = { lat: pos.lat, lng: pos.lng, at: pos.deviceTs, speedKmph: pos.speed };
    }
  }
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex');
  // Only what the consignee needs: no freight, crew or other customers' goods.
  return c.json({
    transporter: view.tenant.name,
    tripNo: view.trip.tripNo,
    consignor: view.customer?.name ?? null,
    stage,
    truck: view.vehicle?.registrationNo ?? null,
    stops: view.stops.map(({ id, ...s }) => ({ ...s, goods: view.goods.filter((g) => g.stopId === id).map(({ stopId: _s, ...g }) => g) })),
    goods: view.goods.map(({ stopId: _s, ...g }) => g),
    deliveredAt: stage === 'DELIVERED' ? view.deliveredAt : null,
    position,
    expiresAt: link.expiresAt,
  });
});
