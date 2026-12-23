import { sql } from 'drizzle-orm';
import { schema, withScope, type Database } from '@viking/db';
import { AppError, GEO_DAILY_LIMITS, type GeoUse } from '@viking/domain';
import type { Principal } from './context.js';
import { todayIst } from './ledger.js';
import { scopeOf, tenantOf } from './middleware.js';

const WHAT: Record<GeoUse, string> = { suggest: 'place searches', place: 'place lookups', routes: 'route searches' };

/**
 * Counts one paid lookup against the company's daily cap, or refuses when the cap is reached.
 * One statement, so two requests at once cannot both take the last slot.
 */
export async function consumeGeoQuota(db: Database, p: Principal, kind: GeoUse): Promise<{ used: number; limit: number }> {
  const tenantId = tenantOf(p);
  const limit = GEO_DAILY_LIMITS[kind];
  const rows = await withScope(db, scopeOf(p), (tx) =>
    tx
      .insert(schema.geoUsage)
      .values({ tenantId, day: todayIst(), kind, count: 1 })
      .onConflictDoUpdate({
        target: [schema.geoUsage.tenantId, schema.geoUsage.day, schema.geoUsage.kind],
        set: { count: sql`${schema.geoUsage.count} + 1` },
        setWhere: sql`${schema.geoUsage.count} < ${limit}`,
      })
      .returning({ count: schema.geoUsage.count }),
  );
  if (!rows.length) throw new AppError('LIMIT_REACHED', `Your company has used today's ${limit} ${WHAT[kind]}. It resets at midnight; you can still click the map to place a geofence.`);
  return { used: rows[0]!.count, limit };
}
