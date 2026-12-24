import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, describeAlert, emergencySchema } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { queueNotifications } from '../notifications.js';
import { relayOutbox } from '../outbox.js';

/** SOS and breakdown reports from the crew of a trip. They reach the office as open alerts. */
export const emergencyRoutes = new Hono<AppEnv>();

const ON_THE_JOB = ['ASSIGNED', 'TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED'];

emergencyRoutes.post('/emergency', requirePermission('trip:progress'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, emergencySchema);
  const now = new Date();
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [found] = await tx.select().from(schema.trip).where(eq(schema.trip.id, input.tripId));
    const [crew] = p.userId
      ? await tx.select({ u: schema.tripCrew.userId }).from(schema.tripCrew).where(and(eq(schema.tripCrew.tripId, input.tripId), eq(schema.tripCrew.userId, p.userId)))
      : [];
    // Only the crew of a trip can raise an alarm for it; to anyone else the trip does not exist.
    const trip = assertFound(crew ? found : undefined, 'Trip');
    if (!trip.vehicleId || !ON_THE_JOB.includes(trip.status)) throw new AppError('CONFLICT', 'This trip is not under way. Call your office.');
    const [me] = await tx.select({ fullName: schema.appUser.fullName, phone: schema.appUser.phone }).from(schema.appUser).where(eq(schema.appUser.id, p.userId!));
    const details = { driver: me?.fullName ?? 'Driver', phone: me?.phone ?? null, tripNo: trip.tripNo, note: input.note || null };
    // Pressing again within five minutes is the same alarm, not a second one.
    const dedupKey = `${input.kind}:${trip.id}:${Math.floor(now.getTime() / 300_000)}`;
    const [made] = await tx
      .insert(schema.alert)
      .values({ tenantId, kind: input.kind, vehicleId: trip.vehicleId, tripId: trip.id, occurredAt: now, lat: input.lat ?? null, lng: input.lng ?? null, details, dedupKey })
      .onConflictDoNothing()
      .returning();
    if (made) await writeAudit(tx, { tenantId, actorUserId: p.userId, action: `emergency.${input.kind.toLowerCase()}`, entity: 'alert', entityId: made.id, after: { tripId: trip.id, note: input.note } });
    // An alarm should not wait for the minute checker: tell the people on the rules now.
    if (made) await queueNotifications(tx, tenantId, now);
    return { raised: Boolean(made), title: describeAlert(input.kind, details) };
  });
  if (out.raised) await relayOutbox(c.get('deps'), { tenantId }).catch(() => undefined);
  return c.json(out, out.raised ? 201 : 200);
});
