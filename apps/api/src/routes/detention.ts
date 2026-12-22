import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, detentionWaiveSchema } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { tripDetention } from '../detention.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

/** Detention on a trip: how long the truck waited, what it comes to, and waiving it. */
export const detentionRoutes = new Hono<AppEnv>();

const noVendors = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});

detentionRoutes.get('/trips/:id/detention', requirePermission('invoice:read'), noVendors, async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, id));
    return tripDetention(tx, assertFound(t, 'Trip'));
  });
  return c.json(out);
});

const lockedStatuses = ['INVOICED', 'PAID', 'CLOSED'];

async function setWaiver(c: Context<AppEnv>, waive: boolean) {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const reason = waive ? (await parseBody(c, detentionWaiveSchema)).reason : null;
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, id)).for('update');
    const trip = assertFound(t, 'Trip');
    if (lockedStatuses.includes(trip.status)) throw new AppError('CONFLICT', 'This trip is already invoiced; issue a credit note instead');
    if (waive === !!trip.detentionWaivedAt) throw new AppError('CONFLICT', waive ? 'Detention is already waived on this trip' : 'Detention is not waived on this trip');
    const [saved] = await tx
      .update(schema.trip)
      .set(
        waive
          ? { detentionWaivedAt: new Date(), detentionWaivedBy: p.userId, detentionWaiveReason: reason, updatedAt: new Date() }
          : { detentionWaivedAt: null, detentionWaivedBy: null, detentionWaiveReason: null, updatedAt: new Date() },
      )
      .where(eq(schema.trip.id, id))
      .returning();
    const result = await tripDetention(tx, saved!);
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: waive ? 'trip.detention_waived' : 'trip.detention_restored',
      entity: 'trip',
      entityId: id,
      after: { reason, amount: result.amount },
    });
    return result;
  });
  return c.json(out);
}

detentionRoutes.post('/trips/:id/detention/waive', requirePermission('invoice:write'), noVendors, (c) => setWaiver(c, true));
detentionRoutes.post('/trips/:id/detention/restore', requirePermission('invoice:write'), noVendors, (c) => setWaiver(c, false));
