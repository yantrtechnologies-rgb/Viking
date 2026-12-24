/** Customer page links: created and withdrawn by the office, opened by the customer without an account. */
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gt, gte, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, PORTAL_DELIVERED_DAYS, PORTAL_LIST_LIMIT, portalLinkSchema, publicStage, type TripStatus } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { invoiceBalances, todayIst } from '../ledger.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

const noVendors = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});

// ------------------------------------------------------------------ office side (signed in)
export const customerPortalRoutes = new Hono<AppEnv>();

customerPortalRoutes.post('/customers/:id/portal-links', requirePermission('customer:write'), noVendors, async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const customerId = idParam(c);
  const { expiresInDays } = await parseBody(c, portalLinkSchema);
  const token = randomBytes(24).toString('base64url');
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [found] = await tx.select({ id: schema.customer.id, name: schema.customer.name, status: schema.customer.status }).from(schema.customer).where(eq(schema.customer.id, customerId));
    const customer = assertFound(found, 'Customer');
    if (customer.status !== 'ACTIVE') throw new AppError('VALIDATION', 'This customer is inactive');
    const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000);
    const [link] = await tx.insert(schema.customerPortalLink).values({ tenantId, customerId, tokenHash: hashToken(token), expiresAt, createdBy: p.userId }).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'customer_portal_link.created', entity: 'customer_portal_link', entityId: link!.id, after: { customerId, expiresAt } });
    return { id: link!.id, customerName: customer.name, expiresAt: link!.expiresAt, token };
  });
  // The token is shown once, here; only its hash is kept.
  return c.json(out, 201);
});

customerPortalRoutes.get('/customers/:id/portal-links', requirePermission('customer:read'), noVendors, async (c) => {
  const customerId = idParam(c);
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const [found] = await tx.select({ id: schema.customer.id }).from(schema.customer).where(eq(schema.customer.id, customerId));
    assertFound(found, 'Customer');
    return tx
      .select({
        id: schema.customerPortalLink.id,
        createdAt: schema.customerPortalLink.createdAt,
        expiresAt: schema.customerPortalLink.expiresAt,
        revokedAt: schema.customerPortalLink.revokedAt,
        viewCount: schema.customerPortalLink.viewCount,
        lastViewedAt: schema.customerPortalLink.lastViewedAt,
        createdByName: schema.appUser.fullName,
      })
      .from(schema.customerPortalLink)
      .leftJoin(schema.appUser, and(eq(schema.appUser.id, schema.customerPortalLink.createdBy), eq(schema.appUser.tenantId, schema.customerPortalLink.tenantId)))
      .where(eq(schema.customerPortalLink.customerId, customerId))
      .orderBy(desc(schema.customerPortalLink.createdAt));
  });
  const now = Date.now();
  return c.json({ items: items.map((l) => ({ ...l, active: !l.revokedAt && l.expiresAt.getTime() > now })) });
});

customerPortalRoutes.post('/portal-links/:id/revoke', requirePermission('customer:write'), noVendors, async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [found] = await tx.select().from(schema.customerPortalLink).where(eq(schema.customerPortalLink.id, id)).for('update');
    const link = assertFound(found, 'Customer page link');
    if (link.revokedAt) throw new AppError('CONFLICT', 'This link was already withdrawn');
    const [saved] = await tx.update(schema.customerPortalLink).set({ revokedAt: new Date(), revokedBy: p.userId }).where(eq(schema.customerPortalLink.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'customer_portal_link.revoked', entity: 'customer_portal_link', entityId: id });
    return { id, revokedAt: saved!.revokedAt };
  });
  return c.json(out);
});

// ------------------------------------------------------------------ customer side (no account)
export const customerPortalPublicRoutes = new Hono<AppEnv>();

const GONE = 'This link has expired or was withdrawn. Ask the transporter for a new one.';
const DELIVERED = ['UNLOADED', 'POD_VERIFIED', 'INVOICED', 'PAID', 'CLOSED'];

customerPortalPublicRoutes.get('/portal/:token', async (c) => {
  const token = c.req.param('token');
  if (!TOKEN_PATTERN.test(token)) throw new AppError('NOT_FOUND', GONE);
  const db = c.get('deps').db;
  // The token alone says which company and customer it belongs to; nothing else is read without that company's scope.
  const [link] = await withScope(db, { tenantId: null, platformAdmin: true }, (tx) =>
    tx
      .select({ id: schema.customerPortalLink.id, tenantId: schema.customerPortalLink.tenantId, customerId: schema.customerPortalLink.customerId, expiresAt: schema.customerPortalLink.expiresAt })
      .from(schema.customerPortalLink)
      .where(and(eq(schema.customerPortalLink.tokenHash, hashToken(token)), isNull(schema.customerPortalLink.revokedAt), gt(schema.customerPortalLink.expiresAt, new Date()))),
  );
  if (!link) throw new AppError('NOT_FOUND', GONE);

  const today = todayIst();
  const view = await withScope(db, { tenantId: link.tenantId }, async (tx) => {
    const [tenant] = await tx.select({ name: schema.tenant.name, status: schema.tenant.status }).from(schema.tenant).where(eq(schema.tenant.id, link.tenantId));
    if (!tenant || tenant.status !== 'ACTIVE') return null;
    const [customer] = await tx.select({ name: schema.customer.name }).from(schema.customer).where(eq(schema.customer.id, link.customerId));
    if (!customer) return null;

    // Every read below is tied to this one customer.
    const mine = eq(schema.trip.customerId, link.customerId);
    const cols = { id: schema.trip.id, tripNo: schema.trip.tripNo, status: schema.trip.status, goodsSummary: schema.trip.goodsSummary, plannedStart: schema.trip.plannedStart, registrationNo: schema.vehicle.registrationNo };
    const withTruck = and(eq(schema.vehicle.id, schema.trip.vehicleId), eq(schema.vehicle.tenantId, schema.trip.tenantId));
    const active = await tx
      .select(cols)
      .from(schema.trip)
      .leftJoin(schema.vehicle, withTruck)
      .where(and(mine, notInArray(schema.trip.status, [...DELIVERED, 'CANCELLED'])))
      .orderBy(desc(schema.trip.createdAt))
      .limit(PORTAL_LIST_LIMIT);
    const since = new Date(Date.now() - PORTAL_DELIVERED_DAYS * 86_400_000);
    const delivered = await tx
      .select({ ...cols, deliveredAt: sql<Date>`min(${schema.tripStatusHistory.createdAt})` })
      .from(schema.trip)
      .innerJoin(schema.tripStatusHistory, and(eq(schema.tripStatusHistory.tripId, schema.trip.id), eq(schema.tripStatusHistory.toStatus, 'UNLOADED')))
      .leftJoin(schema.vehicle, withTruck)
      .where(and(mine, inArray(schema.trip.status, DELIVERED), gte(schema.tripStatusHistory.createdAt, since)))
      .groupBy(schema.trip.id, schema.vehicle.registrationNo)
      .orderBy(desc(sql`min(${schema.tripStatusHistory.createdAt})`))
      .limit(PORTAL_LIST_LIMIT);
    const tripIds = [...active, ...delivered].map((t) => t.id);
    const stops = tripIds.length
      ? await tx.select({ tripId: schema.tripStop.tripId, kind: schema.tripStop.kind, name: schema.tripStop.name, seq: schema.tripStop.seq }).from(schema.tripStop).where(inArray(schema.tripStop.tripId, tripIds)).orderBy(asc(schema.tripStop.seq))
      : [];

    const invoices = await tx
      .select({ id: schema.invoice.id, invoiceNo: schema.invoice.invoiceNo, invoiceDate: schema.invoice.invoiceDate, dueDate: schema.invoice.dueDate, total: schema.invoice.total })
      .from(schema.invoice)
      .where(and(eq(schema.invoice.customerId, link.customerId), eq(schema.invoice.status, 'ISSUED')))
      .orderBy(asc(schema.invoice.dueDate));
    const balances = await invoiceBalances(tx, invoices.map((i) => i.id));

    await tx
      .update(schema.customerPortalLink)
      .set({ viewCount: sql`${schema.customerPortalLink.viewCount} + 1`, lastViewedAt: new Date() })
      .where(eq(schema.customerPortalLink.id, link.id));
    return { tenant, customer, active, delivered, stops, invoices, balances };
  });
  if (!view) throw new AppError('NOT_FOUND', GONE);

  const route = (tripId: string) => {
    const s = view.stops.filter((x) => x.tripId === tripId);
    return { from: s.find((x) => x.kind === 'PICKUP')?.name ?? null, to: s.filter((x) => x.kind === 'DELIVERY').at(-1)?.name ?? null };
  };
  const unpaid = view.invoices
    .map((i) => ({ invoiceNo: i.invoiceNo, invoiceDate: i.invoiceDate, dueDate: i.dueDate, total: i.total, balance: view.balances.get(i.id)?.balance ?? 0, overdue: i.dueDate < today }))
    .filter((i) => i.balance > 0);

  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex');
  // Only this customer's own consignments and invoices: no freight per trip, costs, crew or internal ids.
  return c.json({
    transporter: view.tenant.name,
    customer: view.customer.name,
    active: view.active.map((t) => ({ tripNo: t.tripNo, stage: publicStage(t.status as TripStatus), goods: t.goodsSummary, truck: t.registrationNo, plannedStart: t.plannedStart, ...route(t.id) })),
    delivered: view.delivered.map((t) => ({ tripNo: t.tripNo, goods: t.goodsSummary, truck: t.registrationNo, deliveredAt: new Date(t.deliveredAt), ...route(t.id) })),
    invoices: unpaid,
    outstanding: Math.round(unpaid.reduce((s, i) => s + i.balance, 0) * 100) / 100,
    overdue: Math.round(unpaid.filter((i) => i.overdue).reduce((s, i) => s + i.balance, 0) * 100) / 100,
    deliveredDays: PORTAL_DELIVERED_DAYS,
    expiresAt: link.expiresAt,
  });
});
