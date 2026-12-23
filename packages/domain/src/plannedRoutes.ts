/**
 * Planned routes: the road a company wants its trucks to take between two places, chosen
 * from the alternatives a route planner offers, and checked against the truck's GPS.
 */
import { z } from 'zod';

/** [longitude, latitude], the order map libraries and the route planner use. */
export type LngLat = [number, number];

/** How far off the route a truck may go before it counts as off route. */
export const CORRIDOR_CHOICES = [500, 1000, 2000, 5000] as const;
export const DEFAULT_CORRIDOR_METRES = 1000;
/** Points kept on a stored route are at least this close to the planner's line. */
export const SIMPLIFY_TOLERANCE_METRES = 25;
export const MAX_ROUTE_POINTS = 4000;
/** Consecutive precise fixes outside the corridor before the truck counts as off route. */
export const OFF_ROUTE_FIXES = 2;

const lngLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const place = z.object({ name: z.string().trim().min(2).max(160), position: lngLat });

export const plannedRouteSchema = z.object({
  name: z.string().trim().min(2).max(120),
  from: place,
  to: place,
  via: z.array(place).max(5).default([]),
  line: z.array(lngLat).min(2).max(MAX_ROUTE_POINTS),
  distanceKm: z.number().positive().max(5000),
  durationMinutes: z.number().int().positive().max(10_000),
  roadLabel: z.string().trim().max(120).nullable().optional(),
  corridorMetres: z.number().int().min(200).max(10_000).default(DEFAULT_CORRIDOR_METRES),
});
export type PlannedRouteInput = z.infer<typeof plannedRouteSchema>;

export const plannedRouteUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  corridorMetres: z.number().int().min(200).max(10_000),
  version: z.number().int().positive(),
});

/** What the planner asks for: the places, in order. */
export const routeQuerySchema = z.object({
  from: lngLat,
  to: lngLat,
  via: z.array(lngLat).max(5).default([]),
});
export const placeSuggestSchema = z.object({
  text: z.string().trim().min(2).max(120),
  near: lngLat.optional(),
});

/**
 * Place search and route planning are paid per request, so each company has a daily cap.
 * Generous for an office (a geofence needs a handful of suggestions and one place lookup),
 * and it bounds what a misused sign-in can cost.
 */
export const GEO_DAILY_LIMITS = { suggest: 3000, place: 500, routes: 500 } as const;
export type GeoUse = keyof typeof GEO_DAILY_LIMITS;
export const geoUseSchema = z.object({ kind: z.enum(['suggest', 'place', 'routes']) });

// ------------------------------------------------------------------ geometry
const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Projects to metres on a flat plane centred on `origin` (accurate over a few hundred km). */
function projector(origin: LngLat) {
  const k = Math.cos(rad(origin[1]));
  return (p: LngLat): [number, number] => [rad(p[0] - origin[0]) * R * k, rad(p[1] - origin[1]) * R];
}

function pointToSegment(p: [number, number], a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Shortest distance in metres from a position to a route line. */
export function distanceToLineMetres(position: LngLat, line: LngLat[]): number {
  if (!line.length) return Infinity;
  const proj = projector(position);
  const p = proj(position);
  if (line.length === 1) return Math.hypot(...proj(line[0]!));
  let best = Infinity;
  let prev = proj(line[0]!);
  for (let i = 1; i < line.length; i++) {
    const cur = proj(line[i]!);
    // Skip segments that cannot be closer than the best so far (cheap bounding check).
    const minX = Math.min(prev[0], cur[0]) - best;
    const maxX = Math.max(prev[0], cur[0]) + best;
    const minY = Math.min(prev[1], cur[1]) - best;
    const maxY = Math.max(prev[1], cur[1]) + best;
    if (p[0] >= minX && p[0] <= maxX && p[1] >= minY && p[1] <= maxY) best = Math.min(best, pointToSegment(p, prev, cur));
    prev = cur;
  }
  return best;
}

/** Drops points that lie within `toleranceMetres` of the line through their neighbours (Douglas-Peucker). */
export function simplifyLine(line: LngLat[], toleranceMetres = SIMPLIFY_TOLERANCE_METRES): LngLat[] {
  if (line.length <= 2) return line.slice();
  const proj = projector(line[0]!);
  const pts = line.map(proj);
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, line.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let i = s + 1; i < e; i++) {
      const d = pointToSegment(pts[i]!, pts[s]!, pts[e]!);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > toleranceMetres) {
      keep[at] = 1;
      stack.push([s, at], [at, e]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

/** A readable default name: "Cuttack to Bhubaneswar via NH16". */
export function defaultRouteName(from: string, to: string, roadLabel?: string | null): string {
  const short = (s: string) => s.split(',')[0]!.trim();
  return `${short(from)} to ${short(to)}${roadLabel ? ` via ${roadLabel}` : ''}`.slice(0, 120);
}
