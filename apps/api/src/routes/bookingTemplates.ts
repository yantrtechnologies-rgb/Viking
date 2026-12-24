/** Regular bookings: trips that repeat on chosen days of the week. */
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import { AppError, BOOK_AHEAD_DAYS, bookNowSchema, bookingTemplateSchema, nextRun } from '@viking/domain';
import { bookFromTemplate } from '../bookingTemplates.js';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { todayIst } from '../ledger.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const bookingTemplateRoutes = new Hono<AppEnv>();

const noVendors = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});
bookingTemplateRoutes.use('/booking-templates', noVendors);
bookingTemplateRoutes.use('/booking-templates/*', noVendors);

async function assertActiveCustomer(tx: Tx, customerId: string) {
  const [cust] = await tx.select({ status: schema.customer.status }).from(schema.customer).where(eq(schema.customer.id, customerId));
  if (assertFound(cust, 'Customer').status !== 'ACTIVE') throw new AppError('VALIDATION', 'This customer is inactive');
}

bookingTemplateRoutes.get('/booking-templates', requirePermission('trip:read'), async (c) => {
  const today = todayIst();
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const rows = await tx
      .select({ t: schema.bookingTemplate, customerName: schema.customer.name })
      .from(schema.bookingTemplate)
      .innerJoin(schema.customer, eq(schema.customer.id, schema.bookingTemplate.customerId))
      .orderBy(desc(schema.bookingTemplate.active), schema.bookingTemplate.name);
    const counts = rows.length
      ? await tx
          .select({ id: schema.trip.bookingTemplateId, n: count() })
          .from(schema.trip)
          .where(inArray(schema.trip.bookingTemplateId, rows.map((r) => r.t.id)))
          .groupBy(schema.trip.bookingTemplateId)
      : [];
    const booked = new Map(counts.map((r) => [r.id, Number(r.n)]));
    return rows.map((r) => ({ ...r.t, customerName: r.customerName, tripsBooked: booked.get(r.t.id) ?? 0, nextRun: nextRun(r.t, today) }));
  });
  return c.json({ items });
});

bookingTemplateRoutes.post('/booking-templates', requirePermission('trip:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, bookingTemplateSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await assertActiveCustomer(tx, input.customerId);
    const [made] = await tx.insert(schema.bookingTemplate).values({ tenantId, ...input, goodsSummary: input.goodsSummary ?? null, createdBy: p.userId }).returning();
    const created = assertFound(made, 'Regular booking');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'booking_template.created', entity: 'booking_template', entityId: created.id, after: input });
    return created;
  });
  return c.json(row, 201);
});

const updateSchema = bookingTemplateSchema.safeExtend({ version: z.number().int().positive() });

bookingTemplateRoutes.put('/booking-templates/:id', requirePermission('trip:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { version, ...input } = await parseBody(c, updateSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [before] = await tx.select().from(schema.bookingTemplate).where(eq(schema.bookingTemplate.id, id));
    assertFound(before, 'Regular booking');
    await assertActiveCustomer(tx, input.customerId);
    const [saved] = await tx
      .update(schema.bookingTemplate)
      .set({ ...input, goodsSummary: input.goodsSummary ?? null, version: version + 1, updatedAt: new Date() })
      .where(and(eq(schema.bookingTemplate.id, id), eq(schema.bookingTemplate.version, version)))
      .returning();
    if (!saved) throw new AppError('CONFLICT', 'This regular booking was changed by someone else; reload and try again');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'booking_template.updated', entity: 'booking_template', entityId: id, before, after: input });
    return saved;
  });
  return c.json(row);
});

/** Book one day's trip by hand: an extra day, or a day before Viking would have booked it. */
bookingTemplateRoutes.post('/booking-templates/:id/book', requirePermission('trip:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { date } = await parseBody(c, bookNowSchema);
  const today = todayIst();
  const last = new Date(Date.parse(`${today}T00:00:00Z`) + BOOK_AHEAD_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (date < today || date > last) throw new AppError('VALIDATION', `Choose a day from today to ${BOOK_AHEAD_DAYS} days ahead`);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [found] = await tx.select().from(schema.bookingTemplate).where(eq(schema.bookingTemplate.id, id)).for('update');
    const t = assertFound(found, 'Regular booking');
    const res = await bookFromTemplate(tx, t, date, p.userId);
    if (!res.booked && res.reason === 'CUSTOMER_INACTIVE') throw new AppError('VALIDATION', 'This customer is inactive');
    if (res.booked) await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'booking_template.booked', entity: 'booking_template', entityId: id, after: { date, tripId: res.tripId, tripNo: res.tripNo } });
    return res;
  });
  return c.json({ booked: out.booked, trip: { id: out.tripId, tripNo: out.tripNo } }, out.booked ? 201 : 200);
});
