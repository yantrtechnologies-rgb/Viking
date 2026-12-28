import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope } from '@viking/db';
import type { AppEnv, Deps } from './context.js';
import { toResponse } from './http.js';
import { authenticate, planGate, requirePermission } from './middleware.js';
import { accessRoutes } from './routes/access.js';
import { branchRoutes } from './routes/branches.js';
import { customerRoutes } from './routes/customers.js';
import { fleetOwnerRoutes } from './routes/fleetOwners.js';
import { tripRoutes } from './routes/trips.js';
import { trackingRoutes } from './routes/tracking.js';
import { integrationRoutes } from './routes/integrations.js';
import { deviceRoutes } from './routes/devices.js';
import { journeyRoutes } from './routes/journey.js';
import { fuelSensorRoutes } from './routes/fuelSensor.js';
import { gpsReviewRoutes } from './routes/gpsReview.js';
import { tripExtraRoutes } from './routes/tripExtras.js';
import { assistantRoutes } from './routes/assistant.js';
import { cargoRoutes } from './routes/cargo.js';
import { fuelRoutes } from './routes/fuel.js';
import { invoiceRoutes } from './routes/invoices.js';
import { paymentRoutes } from './routes/payments.js';
import { settlementRoutes } from './routes/settlements.js';
import { rateRoutes } from './routes/rates.js';
import { tallyRoutes } from './routes/tally.js';
import { reportRoutes } from './routes/reports.js';
import { alertRoutes } from './routes/alerts.js';
import { savingsRoutes } from './routes/savings.js';
import { driverRoutes } from './routes/drivers.js';
import { phoneGpsRoutes } from './routes/phoneGps.js';
import { detentionRoutes } from './routes/detention.js';
import { maintenanceRoutes } from './routes/maintenance.js';
import { tyreRoutes } from './routes/tyres.js';
import { attendanceRoutes } from './routes/attendance.js';
import { leakageRoutes } from './routes/leakage.js';
import { quotationRoutes } from './routes/quotations.js';
import { emergencyRoutes } from './routes/emergency.js';
import { notificationRoutes } from './routes/notifications.js';
import { bookingTemplateRoutes } from './routes/bookingTemplates.js';
import { inventoryRoutes } from './routes/inventory.js';
import { customerPortalPublicRoutes, customerPortalRoutes } from './routes/customerPortal.js';
import { publicRoutes, trackingLinkRoutes } from './routes/trackingLinks.js';
import { inboxRoutes } from './routes/inbox.js';
import { plannedRouteRoutes } from './routes/plannedRoutes.js';
import { geoRoutes } from './routes/geo.js';
import { consumeGeoQuota } from './geoQuota.js';
import { parseBody } from './http.js';
import { PLAN_FEATURES, geoUseSchema } from '@viking/domain';
import { platformRoutes } from './routes/platform.js';
import { vehicleRoutes } from './routes/vehicles.js';

export function createApp(deps: Deps, log: (msg: string, data?: unknown) => void = () => undefined) {
  const app = new Hono<AppEnv>();

  app.onError((err, c) => {
    const { status, body } = toResponse(err);
    if (status >= 500) log('unhandled error', { path: c.req.path, err: String((err as Error)?.stack ?? err) });
    return c.json(body, status as 400);
  });
  app.notFound((c) => c.json({ error: 'NOT_FOUND', message: 'Not found' }, 404));

  app.get('/health', (c) => c.json({ ok: true }));
  // Customer tracking pages: no account; the link's own token is the only key.
  app.use('/public/*', async (c, next) => {
    c.set('deps', deps);
    await next();
  });
  app.route('/public', publicRoutes);
  app.route('/public', customerPortalPublicRoutes);

  const v1 = new Hono<AppEnv>();
  v1.use('*', authenticate(deps));
  // What the company's plan includes, checked once here for every route.
  v1.use('*', planGate());
  v1.get('/me', async (c) => {
    const p = c.get('principal');
    const names = p.tenantId
      ? await withScope(deps.db, { tenantId: p.tenantId }, async (tx) => {
          const [t] = await tx.select({ name: schema.tenant.name, slug: schema.tenant.slug, features: schema.tenant.features }).from(schema.tenant).where(eq(schema.tenant.id, p.tenantId!));
          const [u] = p.userId
            ? await tx
                .select({ fullName: schema.appUser.fullName, email: schema.appUser.email, employeeCode: schema.appUser.employeeCode })
                .from(schema.appUser)
                .where(eq(schema.appUser.id, p.userId))
            : [];
          const [o] = p.fleetOwnerId
            ? await tx.select({ name: schema.fleetOwner.name }).from(schema.fleetOwner).where(eq(schema.fleetOwner.id, p.fleetOwnerId))
            : [];
          return { features: t?.features ?? [...PLAN_FEATURES], tenantName: t?.name ?? null, companyCode: t?.slug ?? null, fullName: u?.fullName ?? null, email: u?.employeeCode ? null : (u?.email ?? null), employeeCode: u?.employeeCode ?? null, fleetOwnerName: o?.name ?? null };
        })
      : { features: [...PLAN_FEATURES] as string[], tenantName: null, companyCode: null, fullName: null, email: null, employeeCode: null, fleetOwnerName: null };
    return c.json({ ...p, ...names, permissions: [...p.permissions].sort() });
  });
  v1.route('/platform', platformRoutes);
  v1.route('/', driverRoutes);
  v1.route('/', phoneGpsRoutes);
  v1.route('/', detentionRoutes);
  v1.route('/', maintenanceRoutes);
  v1.route('/', tyreRoutes);
  v1.route('/', attendanceRoutes);
  v1.route('/', leakageRoutes);
  v1.route('/', quotationRoutes);
  v1.route('/', emergencyRoutes);
  v1.route('/', notificationRoutes);
  v1.route('/', bookingTemplateRoutes);
  v1.route('/', inventoryRoutes);
  v1.route('/', customerPortalRoutes);
  v1.route('/', trackingLinkRoutes);
  v1.route('/', inboxRoutes);
  v1.route('/', plannedRouteRoutes);
  // In AWS, /v1/geo/* is served by its own function (geo.ts); this copy serves the local demo and tests.
  v1.use('/geo/*', requirePermission('geofence:write'));
  v1.route('/', geoRoutes<AppEnv>(() => deps.geo, async (c, kind) => void (await consumeGeoQuota(deps.db, c.get('principal'), kind))));
  // The AWS place-search function has no database: before each paid lookup it asks here, with the
  // caller's own token, whether they may edit geofences and whether the company is under its cap.
  v1.post('/geo-quota', requirePermission('geofence:write'), async (c) => {
    const { kind } = await parseBody(c, geoUseSchema);
    return c.json(await consumeGeoQuota(deps.db, c.get('principal'), kind));
  });
  v1.route('/branches', branchRoutes);
  v1.route('/vehicles', vehicleRoutes);
  v1.route('/fleet-owners', fleetOwnerRoutes);
  v1.route('/trips', tripRoutes);
  v1.route('/customers', customerRoutes);
  v1.route('/', trackingRoutes);
  v1.route('/', integrationRoutes);
  v1.route('/', deviceRoutes);
  v1.route('/', journeyRoutes);
  v1.route('/', fuelSensorRoutes);
  v1.route('/', gpsReviewRoutes);
  v1.route('/', tripExtraRoutes);
  v1.route('/', assistantRoutes);
  v1.route('/', cargoRoutes);
  v1.route('/', fuelRoutes);
  v1.route('/', invoiceRoutes);
  v1.route('/', paymentRoutes);
  v1.route('/', settlementRoutes);
  v1.route('/', rateRoutes);
  v1.route('/', tallyRoutes);
  v1.route('/', reportRoutes);
  v1.route('/', savingsRoutes);
  v1.route('/', alertRoutes);
  v1.route('/', accessRoutes);
  app.route('/v1', v1);
  return app;
}
