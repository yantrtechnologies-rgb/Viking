import { and, asc, count, eq, gte, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, setTenant, withScope, writeAudit } from '@viking/db';
import { AppError, DEFAULT_ROLES, assignBillingSchema, assignDiscountSchema, assignPlanSchema, discountRunning, discountSchema, priceQuote, fleetHeadroom, istMonthBounds, onboardTenantSchema, planSchema, usageMonthSchema } from '@viking/domain';
import { todayIst } from '../ledger.js';
import { dropLiveConnections, type AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePlatformAdmin } from '../middleware.js';
import { relayOutbox } from '../outbox.js';

export const platformRoutes = new Hono<AppEnv>();
platformRoutes.use('*', requirePlatformAdmin);

platformRoutes.get('/tenants', async (c) => {
  const rows = await withScope(c.get('deps').db, { tenantId: null, platformAdmin: true }, (tx) =>
    tx.select().from(schema.tenant).orderBy(asc(schema.tenant.name)),
  );
  return c.json({ items: rows });
});

/**
 * Onboards a transport company in one transaction: tenant, default roles with their
 * permissions, a head-office branch, and the Company Admin user (invited by email
 * through the outbox, which a non-VPC function turns into a Cognito invitation).
 */
platformRoutes.post('/tenants', async (c) => {
  const input = await parseBody(c, onboardTenantSchema);
  const deps = c.get('deps');
  const result = await withScope(deps.db, { tenantId: null, platformAdmin: true }, async (tx) => {
    const [t] = await tx
      .insert(schema.tenant)
      .values({ name: input.name, slug: input.slug, fleetLimit: input.fleetLimit })
      .returning();
    const tenant = assertFound(t, 'Tenant');
    await setTenant(tx, tenant.id);

    let adminRoleId = '';
    for (const r of DEFAULT_ROLES) {
      const [role] = await tx
        .insert(schema.role)
        .values({ tenantId: tenant.id, name: r.name, description: r.description, isSystem: r.isSystem })
        .returning();
      const created = assertFound(role, 'Role');
      if (r.name === 'COMPANY_ADMIN') adminRoleId = created.id;
      if (r.permissions.length) {
        await tx
          .insert(schema.rolePermission)
          .values(r.permissions.map((code) => ({ tenantId: tenant.id, roleId: created.id, permissionCode: code })));
      }
    }

    const [hq] = await tx
      .insert(schema.branch)
      .values({ tenantId: tenant.id, code: 'HQ', name: 'Head office' })
      .returning();
    const [admin] = await tx
      .insert(schema.appUser)
      .values({
        tenantId: tenant.id,
        email: input.admin.email,
        fullName: input.admin.fullName,
        phone: input.admin.phone,
        branchId: hq?.id,
      })
      .returning();
    const adminUser = assertFound(admin, 'User');
    await tx.insert(schema.userRole).values({ tenantId: tenant.id, userId: adminUser.id, roleId: adminRoleId });

    await enqueueEvent(tx, tenant.id, 'user.invited', {
      userId: adminUser.id,
      email: adminUser.email,
      fullName: adminUser.fullName,
      tenantId: tenant.id,
    });
    await writeAudit(tx, {
      tenantId: tenant.id,
      actorUserId: null,
      action: 'tenant.onboarded',
      entity: 'tenant',
      entityId: tenant.id,
      after: { name: tenant.name, slug: tenant.slug, fleetLimit: tenant.fleetLimit, adminEmail: adminUser.email },
    });
    return { tenant, adminUserId: adminUser.id };
  });
  await relayOutbox(deps, { tenantId: result.tenant.id }).catch(() => undefined);
  return c.json(result, 201);
});

/** Re-sends the invitation to the company's administrators who have not signed in yet. */
platformRoutes.post('/tenants/:id/resend-invitations', async (c) => {
  const id = idParam(c);
  const deps = c.get('deps');
  const sent = await withScope(deps.db, { tenantId: null, platformAdmin: true }, async (tx) => {
    const [t] = await tx.select().from(schema.tenant).where(eq(schema.tenant.id, id));
    assertFound(t, 'Tenant');
    await setTenant(tx, id);
    const pending = await tx
      .select({ id: schema.appUser.id, email: schema.appUser.email, fullName: schema.appUser.fullName })
      .from(schema.appUser)
      .innerJoin(schema.userRole, eq(schema.userRole.userId, schema.appUser.id))
      .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId))
      .where(and(eq(schema.appUser.status, 'INVITED'), eq(schema.role.name, 'COMPANY_ADMIN')));
    for (const u of pending) {
      await enqueueEvent(tx, id, 'user.reinvited', { userId: u.id, email: u.email, fullName: u.fullName, tenantId: id });
    }
    await writeAudit(tx, { tenantId: id, actorUserId: null, action: 'tenant.invitations_resent', entity: 'tenant', entityId: id, after: { count: pending.length } });
    return pending.map((u) => u.email);
  });
  await relayOutbox(deps, { tenantId: id }).catch(() => undefined);
  return c.json({ sent });
});

const statusSchema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) });

platformRoutes.patch('/tenants/:id/status', async (c) => {
  const id = idParam(c);
  const { status } = await parseBody(c, statusSchema);
  const row = await withScope(c.get('deps').db, { tenantId: null, platformAdmin: true }, async (tx) => {
    const [t] = await tx
      .update(schema.tenant)
      .set({ status, updatedAt: new Date() })
      .where(eq(schema.tenant.id, id))
      .returning();
    const updated = assertFound(t, 'Tenant');
    await setTenant(tx, id);
    await writeAudit(tx, {
      tenantId: id,
      actorUserId: null,
      action: `tenant.${status === 'ACTIVE' ? 'reactivated' : 'suspended'}`,
      entity: 'tenant',
      entityId: id,
      after: { status },
    });
    return updated;
  });
  if (status === 'SUSPENDED') await dropLiveConnections(c.get('deps'), id);
  return c.json(row);
});

// ------------------------------------------------------------------ plans
const platform = { tenantId: null, platformAdmin: true } as const;

platformRoutes.get('/plans', async (c) => {
  const out = await withScope(c.get('deps').db, platform, async (tx) => {
    const plans = await tx.select().from(schema.plan).orderBy(asc(schema.plan.monthlyPrice), asc(schema.plan.name));
    const tenants = await tx.select({ planId: schema.tenant.planId }).from(schema.tenant);
    return plans.map((p) => ({ ...p, companies: tenants.filter((t) => t.planId === p.id).length }));
  });
  return c.json({ items: out });
});

platformRoutes.post('/plans', async (c) => {
  const input = await parseBody(c, planSchema);
  const row = await withScope(c.get('deps').db, platform, async (tx) => {
    const [same] = await tx.select({ id: schema.plan.id }).from(schema.plan).where(sql`lower(${schema.plan.name}) = lower(${input.name})`);
    if (same) throw new AppError('CONFLICT', 'There is already a plan with this name');
    const [made] = await tx.insert(schema.plan).values(input).returning();
    return made;
  });
  return c.json(row, 201);
});

platformRoutes.put('/plans/:id', async (c) => {
  const id = idParam(c);
  const input = await parseBody(c, planSchema);
  const row = await withScope(c.get('deps').db, platform, async (tx) => {
    const [before] = await tx.select().from(schema.plan).where(eq(schema.plan.id, id));
    assertFound(before, 'Plan');
    const [same] = await tx.select({ id: schema.plan.id }).from(schema.plan).where(and(sql`lower(${schema.plan.name}) = lower(${input.name})`, ne(schema.plan.id, id)));
    if (same) throw new AppError('CONFLICT', 'There is already a plan with this name');
    const [saved] = await tx.update(schema.plan).set({ ...input, updatedAt: new Date() }).where(eq(schema.plan.id, id)).returning();
    // Companies on the plan get its new truck allowance. Trucks already added stay; the limit
    // only stops new ones.
    // The same goes for what the plan includes.
    // A plan priced per truck leaves each company its own truck count.
    await tx.update(schema.tenant).set({ ...(input.perTruck ? {} : { fleetLimit: input.fleetLimit }), features: input.features, historyDays: input.historyDays ?? null, geofenceLimit: input.geofenceLimit ?? null, updatedAt: new Date() }).where(eq(schema.tenant.planId, id));
    return saved;
  });
  return c.json(row);
});

/** Puts a company on a plan (or takes it off one). The plan's truck allowance becomes the company's. */
platformRoutes.put('/tenants/:id/plan', async (c) => {
  const id = idParam(c);
  const { planId, trucks } = await parseBody(c, assignPlanSchema);
  const row = await withScope(c.get('deps').db, platform, async (tx) => {
    const [t] = await tx.select().from(schema.tenant).where(eq(schema.tenant.id, id));
    const before = assertFound(t, 'Tenant');
    let fleetLimit = before.fleetLimit;
    let planName: string | null = null;
    // Off a plan, a company has every add-on, as before plans listed them.
    let features: string[] | null = null;
    let historyDays: number | null = null;
    let geofenceLimit: number | null = null;
    if (planId) {
      const [p] = await tx.select().from(schema.plan).where(eq(schema.plan.id, planId));
      const plan = assertFound(p, 'Plan');
      if (!plan.active) throw new AppError('VALIDATION', 'This plan is no longer offered');
      // Priced per truck: the company subscribes to its own number of trucks, never fewer than the plan's minimum.
      fleetLimit = plan.perTruck ? Math.max(trucks ?? before.fleetLimit, plan.minTrucks ?? 1) : plan.fleetLimit;
      planName = plan.name;
      features = plan.features;
      historyDays = plan.historyDays;
      geofenceLimit = plan.geofenceLimit;
    }
    const [saved] = await tx.update(schema.tenant).set({ planId, fleetLimit, features, historyDays, geofenceLimit, updatedAt: new Date() }).where(eq(schema.tenant.id, id)).returning();
    await setTenant(tx, id);
    await writeAudit(tx, { tenantId: id, actorUserId: null, action: 'tenant.plan_changed', entity: 'tenant', entityId: id, before: { planId: before.planId, fleetLimit: before.fleetLimit }, after: { planId, planName, fleetLimit } });
    return saved;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ discounts
platformRoutes.get('/discounts', async (c) => {
  const out = await withScope(c.get('deps').db, platform, async (tx) => {
    const discounts = await tx.select().from(schema.discount).orderBy(asc(schema.discount.name));
    const tenants = await tx.select({ discountId: schema.tenant.discountId }).from(schema.tenant);
    return discounts.map((d) => ({ ...d, companies: tenants.filter((t) => t.discountId === d.id).length }));
  });
  return c.json({ items: out });
});

platformRoutes.post('/discounts', async (c) => {
  const input = await parseBody(c, discountSchema);
  const row = await withScope(c.get('deps').db, platform, async (tx) => {
    const [same] = await tx.select({ id: schema.discount.id }).from(schema.discount).where(sql`lower(${schema.discount.name}) = lower(${input.name})`);
    if (same) throw new AppError('CONFLICT', 'There is already a discount with this name');
    const [made] = await tx.insert(schema.discount).values(input).returning();
    return made;
  });
  return c.json(row, 201);
});

platformRoutes.put('/discounts/:id', async (c) => {
  const id = idParam(c);
  const input = await parseBody(c, discountSchema);
  const row = await withScope(c.get('deps').db, platform, async (tx) => {
    const [before] = await tx.select().from(schema.discount).where(eq(schema.discount.id, id));
    assertFound(before, 'Discount');
    const [same] = await tx.select({ id: schema.discount.id }).from(schema.discount).where(and(sql`lower(${schema.discount.name}) = lower(${input.name})`, ne(schema.discount.id, id)));
    if (same) throw new AppError('CONFLICT', 'There is already a discount with this name');
    const [saved] = await tx.update(schema.discount).set({ ...input, updatedAt: new Date() }).where(eq(schema.discount.id, id)).returning();
    return saved;
  });
  return c.json(row);
});

/** Gives a company a discount on its subscription (or takes it away). It runs from now. */
platformRoutes.put('/tenants/:id/discount', async (c) => {
  const id = idParam(c);
  const { discountId } = await parseBody(c, assignDiscountSchema);
  const row = await withScope(c.get('deps').db, platform, async (tx) => {
    const [t] = await tx.select().from(schema.tenant).where(eq(schema.tenant.id, id));
    const before = assertFound(t, 'Tenant');
    let name: string | null = null;
    if (discountId) {
      const [d] = await tx.select().from(schema.discount).where(eq(schema.discount.id, discountId));
      const discount = assertFound(d, 'Discount');
      if (!discount.active) throw new AppError('VALIDATION', 'This discount is no longer offered');
      name = discount.name;
    }
    // Giving the same discount again does not restart its months.
    const since = discountId ? (discountId === before.discountId ? before.discountSince : new Date()) : null;
    const [saved] = await tx.update(schema.tenant).set({ discountId, discountSince: since, updatedAt: new Date() }).where(eq(schema.tenant.id, id)).returning();
    await setTenant(tx, id);
    await writeAudit(tx, { tenantId: id, actorUserId: null, action: 'tenant.discount_changed', entity: 'tenant', entityId: id, before: { discountId: before.discountId }, after: { discountId, discountName: name } });
    return saved;
  });
  return c.json(row);
});

/** Records whether a company pays month by month or once a year. */
platformRoutes.put('/tenants/:id/billing', async (c) => {
  const id = idParam(c);
  const { billing } = await parseBody(c, assignBillingSchema);
  const row = await withScope(c.get('deps').db, platform, async (tx) => {
    const [t] = await tx.select().from(schema.tenant).where(eq(schema.tenant.id, id));
    const before = assertFound(t, 'Company');
    const [saved] = await tx.update(schema.tenant).set({ billing, updatedAt: new Date() }).where(eq(schema.tenant.id, id)).returning();
    await setTenant(tx, id);
    await writeAudit(tx, { tenantId: id, actorUserId: null, action: 'tenant.billing_changed', entity: 'tenant', entityId: id, before: { billing: before.billing }, after: { billing } });
    return saved;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ usage
/** What each company used in one month (India time). Counts only; no company's records are shown. */
platformRoutes.get('/usage', async (c) => {
  const month = usageMonthSchema.safeParse(c.req.query('month') ?? todayIst().slice(0, 7));
  if (!month.success) throw new AppError('VALIDATION', 'Use a month like 2026-12');
  const { from, to, firstDay, nextFirstDay } = istMonthBounds(month.data);
  const db = c.get('deps').db;
  const { tenants, plans, discounts } = await withScope(db, platform, async (tx) => ({
    tenants: await tx.select().from(schema.tenant).orderBy(asc(schema.tenant.name)),
    plans: await tx.select().from(schema.plan),
    discounts: await tx.select().from(schema.discount),
  }));
  const planOf = new Map(plans.map((p) => [p.id, p]));
  const discountOf = new Map(discounts.map((d) => [d.id, d]));
  const n = (rows: Array<{ n: number | string }>) => Number(rows[0]?.n ?? 0);
  const items = [];
  for (const t of tenants) {
    // Each company's numbers are read inside that company's own scope, like any of its users would.
    const used = await withScope(db, { tenantId: t.id }, async (tx) => {
      const inMonth = <T extends { createdAt: unknown }>(table: T) => and(gte(table.createdAt as never, from), lt(table.createdAt as never, to));
      const [geo] = await tx
        .select({ n: sql<string>`coalesce(sum(${schema.geoUsage.count}), 0)` })
        .from(schema.geoUsage)
        .where(and(gte(schema.geoUsage.day, firstDay), lt(schema.geoUsage.day, nextFirstDay)));
      const [inv] = await tx
        .select({ n: count(), total: sql<string>`coalesce(sum(${schema.invoice.total}), 0)` })
        .from(schema.invoice)
        .where(and(ne(schema.invoice.status, 'DRAFT'), gte(schema.invoice.invoiceDate, firstDay), lt(schema.invoice.invoiceDate, nextFirstDay)));
      return {
        activeVehicles: n(await tx.select({ n: count() }).from(schema.vehicle).where(ne(schema.vehicle.status, 'INACTIVE'))),
        people: n(await tx.select({ n: count() }).from(schema.appUser).where(ne(schema.appUser.status, 'DISABLED'))),
        trips: n(await tx.select({ n: count() }).from(schema.trip).where(inMonth(schema.trip))),
        invoices: Number(inv?.n ?? 0),
        invoicedAmount: Number(inv?.total ?? 0),
        whatsappMessages: n(await tx.select({ n: count() }).from(schema.notification).where(inMonth(schema.notification))),
        mapLookups: Number(geo?.n ?? 0),
        assistantQuestions: Number(
          (
            await tx
              .select({ n: sql<string>`coalesce(sum(${schema.assistantUsage.questions}), 0)` })
              .from(schema.assistantUsage)
              .where(and(gte(schema.assistantUsage.day, firstDay), lt(schema.assistantUsage.day, nextFirstDay)))
          )[0]?.n ?? 0,
        ),
      };
    });
    const plan = t.planId ? planOf.get(t.planId) : undefined;
    const given = t.discountId ? discountOf.get(t.discountId) : undefined;
    const running = given && discountRunning(given, t.discountSince) ? given : null;
    items.push({
      tenantId: t.id,
      name: t.name,
      status: t.status,
      planId: t.planId,
      planName: plan?.name ?? null,
      // What the company pays a month after its discount, while the discount is still running.
      monthlyPrice: plan ? priceQuote({ plan, trucks: t.fleetLimit, billing: 'MONTHLY', discount: running }).total.net : null,
      listPrice: plan ? priceQuote({ plan, trucks: t.fleetLimit, billing: 'MONTHLY' }).total.net : null,
      // For a company that pays once a year: the year's price, after and before its discount.
      billing: t.billing,
      yearlyPrice: plan && t.billing === 'YEARLY' ? priceQuote({ plan, trucks: t.fleetLimit, billing: 'YEARLY', discount: running }).total.net : null,
      yearlyListPrice: plan && t.billing === 'YEARLY' ? priceQuote({ plan, trucks: t.fleetLimit, billing: 'YEARLY' }).total.net : null,
      perTruck: plan?.perTruck ?? false,
      discountId: t.discountId,
      discountName: given?.name ?? null,
      discountEnded: Boolean(given && !running),
      fleetLimit: t.fleetLimit,
      ...used,
      fleet: fleetHeadroom(used.activeVehicles, t.fleetLimit),
    });
  }
  const active = items.filter((i) => i.status === 'ACTIVE');
  return c.json({
    month: month.data,
    summary: {
      companies: active.length,
      monthlyRevenue: Math.round(active.reduce((s, i) => s + (i.monthlyPrice ?? 0), 0) * 100) / 100,
      withoutPlan: active.filter((i) => !i.planId).length,
      nearLimit: active.filter((i) => i.fleet.state !== 'OK').length,
    },
    items,
  });
});

// ------------------------------------------------------------------ health
/** A truck that reported within this long counts as reporting now. */
const REPORTING_MINUTES = 60;
/** Thresholds past which something is listed as needing a look. */
const OUTBOX_LATE_MINUTES = 10;
const CHECKER_LATE_MINUTES = 15;
const SOS_LATE_MINUTES = 30;

/**
 * How the platform is doing right now, for Xolnet: is the database answering, are events being
 * passed on, is the alert checker running, and per company how many trucks are reporting and
 * whether an emergency is waiting. Counts only; no company's records are shown.
 */
platformRoutes.get('/health', async (c) => {
  const deps = c.get('deps');
  const now = new Date();
  const minutesSince = (d: Date | null | undefined) => (d ? Math.round((now.getTime() - d.getTime()) / 60_000) : null);
  const n = (rows: Array<{ n: number | string }>) => Number(rows[0]?.n ?? 0);

  const started = Date.now();
  const tenants = await withScope(deps.db, platform, (tx) => tx.select().from(schema.tenant).where(eq(schema.tenant.status, 'ACTIVE')).orderBy(asc(schema.tenant.name)));
  const databaseMs = Date.now() - started;

  let outboxPending = 0;
  let outboxOldest: Date | null = null;
  let checkerLast: Date | null = null;
  let lastPosition: Date | null = null;
  const companies = [];
  for (const t of tenants) {
    const positions = deps.tracking ? await deps.tracking.positions(t.id) : [];
    const reporting = positions.filter((x) => now.getTime() - Date.parse(x.deviceTs) <= REPORTING_MINUTES * 60_000).length;
    const newest = positions.reduce<Date | null>((a, x) => (!a || Date.parse(x.deviceTs) > a.getTime() ? new Date(x.deviceTs) : a), null);
    if (newest && (!lastPosition || newest > lastPosition)) lastPosition = newest;
    const row = await withScope(deps.db, { tenantId: t.id }, async (tx) => {
      const [pending] = await tx.select({ n: count(), oldest: sql<Date | null>`min(${schema.outboxEvent.createdAt})` }).from(schema.outboxEvent).where(isNull(schema.outboxEvent.relayedAt));
      const [checker] = await tx.select({ last: sql<Date | null>`max(${schema.vehicleAlertState.updatedAt})` }).from(schema.vehicleAlertState);
      const [emergency] = await tx
        .select({ n: count(), oldest: sql<Date | null>`min(${schema.alert.createdAt})` })
        .from(schema.alert)
        .where(and(eq(schema.alert.status, 'OPEN'), inArray(schema.alert.kind, ['SOS', 'BREAKDOWN'])));
      return {
        activeVehicles: n(await tx.select({ n: count() }).from(schema.vehicle).where(ne(schema.vehicle.status, 'INACTIVE'))),
        openAlerts: n(await tx.select({ n: count() }).from(schema.alert).where(eq(schema.alert.status, 'OPEN'))),
        messagesToday: n(await tx.select({ n: count() }).from(schema.notification).where(gte(schema.notification.createdAt, new Date(now.getTime() - 86_400_000)))),
        pending: Number(pending?.n ?? 0),
        pendingOldest: pending?.oldest ? new Date(pending.oldest) : null,
        checkerLast: checker?.last ? new Date(checker.last) : null,
        emergencies: Number(emergency?.n ?? 0),
        emergencyOldest: emergency?.oldest ? new Date(emergency.oldest) : null,
      };
    });
    outboxPending += row.pending;
    if (row.pendingOldest && (!outboxOldest || row.pendingOldest < outboxOldest)) outboxOldest = row.pendingOldest;
    if (row.checkerLast && (!checkerLast || row.checkerLast > checkerLast)) checkerLast = row.checkerLast;
    companies.push({
      tenantId: t.id,
      name: t.name,
      activeVehicles: row.activeVehicles,
      trucksWithPosition: positions.length,
      trucksReporting: reporting,
      lastPositionMinutesAgo: minutesSince(newest),
      openAlerts: row.openAlerts,
      emergenciesWaiting: row.emergencies,
      oldestEmergencyMinutes: minutesSince(row.emergencyOldest),
      messagesLast24h: row.messagesToday,
    });
  }

  const outboxOldestMinutes = minutesSince(outboxOldest);
  const checkerMinutes = minutesSince(checkerLast);
  const positionMinutes = minutesSince(lastPosition);
  const attention: string[] = [];
  if (outboxOldestMinutes !== null && outboxOldestMinutes > OUTBOX_LATE_MINUTES) attention.push(`Events have been waiting to be passed on for ${outboxOldestMinutes} minutes (${outboxPending} waiting). Invitations, WhatsApp and email messages and tracker changes depend on this.`);
  // The checker only writes when a truck has reported something new, so silence means trouble only while trucks are reporting.
  if (positionMinutes !== null && positionMinutes <= 5 && (checkerMinutes === null || checkerMinutes > CHECKER_LATE_MINUTES)) attention.push(`Trucks are reporting but the alert checker has not recorded anything for ${checkerMinutes ?? 'a long'} minutes.`);
  for (const co of companies) {
    if (co.emergenciesWaiting && (co.oldestEmergencyMinutes ?? 0) > SOS_LATE_MINUTES) attention.push(`${co.name}: ${co.emergenciesWaiting} SOS or breakdown ${co.emergenciesWaiting === 1 ? 'alert has' : 'alerts have'} been open for ${co.oldestEmergencyMinutes} minutes.`);
  }

  return c.json({
    checkedAt: now.toISOString(),
    database: { ok: true, answeredInMs: databaseMs },
    outbox: { waiting: outboxPending, oldestMinutes: outboxOldestMinutes },
    alertChecker: { lastRecordedMinutesAgo: checkerMinutes },
    tracking: { lastPositionMinutesAgo: positionMinutes, trucksReporting: companies.reduce((a, x) => a + x.trucksReporting, 0), trucksWithPosition: companies.reduce((a, x) => a + x.trucksWithPosition, 0) },
    messaging: { whatsappConnected: Boolean(deps.notifications?.connected), emailFrom: deps.notifications?.emailFrom ?? null },
    attention,
    companies,
  });
});
