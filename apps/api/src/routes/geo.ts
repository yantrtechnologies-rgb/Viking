import { Hono, type Context, type Env } from 'hono';
import { AppError, placeSuggestSchema, routeQuerySchema, type GeoUse, type LngLat } from '@viking/domain';
import { parseBody } from '../http.js';

/**
 * Place search and route planning for the office screens, so nobody types coordinates.
 * In AWS this runs as its own small function outside the private network (the business API
 * has no internet access), behind the same sign-in check; locally a stand-in answers.
 */
export interface PlaceSuggestion {
  id: string;
  title: string;
  address: string | null;
}
export interface PlaceDetail {
  id: string;
  name: string;
  address: string | null;
  position: LngLat;
}
export interface RouteOption {
  line: LngLat[];
  distanceKm: number;
  durationMinutes: number;
  roadLabel: string | null;
}
export interface GeoProvider {
  suggest(text: string, near?: LngLat): Promise<PlaceSuggestion[]>;
  place(id: string): Promise<PlaceDetail | null>;
  routes(from: LngLat, to: LngLat, via: LngLat[]): Promise<RouteOption[]>;
}

/** Odisha, where most customers start; searches lean towards it unless told otherwise. */
export const DEFAULT_NEAR: LngLat = [85.82, 20.3];

/**
 * Called before every paid lookup: checks that the caller may edit geofences and counts the
 * request against their company's daily cap. Throws to refuse.
 */
export type GeoGate<E extends Env> = (c: Context<E>, kind: GeoUse) => Promise<void>;

export function geoRoutes<E extends Env>(provider: () => GeoProvider | undefined, gate: GeoGate<E>) {
  const r = new Hono<E>();
  const need = () => {
    const p = provider();
    if (!p) throw new AppError('CONFLICT', 'Place search is not set up on this server');
    return p;
  };
  r.post('/geo/places/suggest', async (c) => {
    const { text, near } = await parseBody(c, placeSuggestSchema);
    await gate(c, 'suggest');
    return c.json({ items: await need().suggest(text, near ?? DEFAULT_NEAR) });
  });
  r.get('/geo/places/:placeId', async (c) => {
    const id = c.req.param('placeId');
    if (!id || id.length > 500) throw new AppError('NOT_FOUND', 'Place not found');
    await gate(c, 'place');
    const place = await need().place(id);
    if (!place) throw new AppError('NOT_FOUND', 'Place not found');
    return c.json(place);
  });
  r.post('/geo/routes', async (c) => {
    const q = await parseBody(c, routeQuerySchema);
    await gate(c, 'routes');
    const items = await need().routes(q.from, q.to, q.via);
    return c.json({ items });
  });
  return r;
}
