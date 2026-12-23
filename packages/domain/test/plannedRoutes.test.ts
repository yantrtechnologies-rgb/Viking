import { describe, expect, it } from 'vitest';
import { evaluateTruck, freshMemory, type AlertSettings, type RouteToFollow, type TrackPoint } from '../src/alerts.js';
import { defaultRouteName, distanceToLineMetres, plannedRouteSchema, simplifyLine, type LngLat } from '../src/plannedRoutes.js';

// A straight north-south road east of Cuttack, about 11 km long.
const road: LngLat[] = [
  [85.9, 20.4],
  [85.9, 20.45],
  [85.9, 20.5],
];
const settings: AlertSettings = { overspeedKmph: null, stoppageMinutes: null, noSignalMinutes: null };
const route: RouteToFollow = { id: 'r1', name: 'Cuttack to Jagatpur via NH16', line: road, corridorMetres: 1000 };
const at = (min: number) => new Date(Date.UTC(2026, 11, 23, 4, 0) + min * 60_000).toISOString();
/** A fix `eastKm` east of the road at a given latitude. */
const pt = (min: number, lat: number, eastKm: number, accuracy = 10): TrackPoint => ({ ts: at(min), lat, lng: 85.9 + eastKm / (111.32 * Math.cos((lat * Math.PI) / 180)), speed: 40, accuracy });

describe('route geometry', () => {
  it('measures the distance from a truck to the road', () => {
    expect(distanceToLineMetres([85.9, 20.42], road)).toBeLessThan(1);
    const d = distanceToLineMetres([pt(0, 20.42, 1.5).lng, 20.42], road);
    expect(d).toBeGreaterThan(1480);
    expect(d).toBeLessThan(1520);
    // Beyond the end of the road, the distance is to its end point.
    expect(distanceToLineMetres([85.9, 20.509], road)).toBeGreaterThan(990);
  });

  it('keeps only the points that change the shape', () => {
    const straight: LngLat[] = Array.from({ length: 101 }, (_, i) => [85.9, 20.4 + i * 0.001]);
    expect(simplifyLine(straight)).toEqual([straight[0], straight[100]]);
    const bend: LngLat[] = [...straight.slice(0, 51), [85.95, 20.45], [86.0, 20.45]];
    const kept = simplifyLine(bend);
    expect(kept).toContainEqual([85.9, 20.45]);
    expect(kept.at(-1)).toEqual([86.0, 20.45]);
    expect(kept.length).toBeLessThan(6);
  });

  it('names routes the way people say them', () => {
    expect(defaultRouteName('Cuttack, Odisha', 'Bhubaneswar, Khordha, Odisha', 'NH16')).toBe('Cuttack to Bhubaneswar via NH16');
    expect(defaultRouteName('Talcher', 'Paradip Port', null)).toBe('Talcher to Paradip Port');
  });

  it('refuses a route without a line or with a tiny corridor', () => {
    const base = { name: 'Test', from: { name: 'Cuttack', position: road[0] }, to: { name: 'Jagatpur', position: road[2] }, distanceKm: 11, durationMinutes: 20 };
    expect(plannedRouteSchema.safeParse({ ...base, line: road }).success).toBe(true);
    expect(plannedRouteSchema.safeParse({ ...base, line: [road[0]] }).success).toBe(false);
    expect(plannedRouteSchema.safeParse({ ...base, line: road, corridorMetres: 50 }).success).toBe(false);
  });
});

describe('off-route alerts', () => {
  const run = (points: TrackPoint[], memory = freshMemory(), r: RouteToFollow | null = route) =>
    evaluateTruck({ vehicleId: 'v1', memory, points, fences: [], settings, now: points.at(-1)!.ts, onTrip: true, route: r });

  it('raises one alert after two fixes in a row outside the corridor, and resets once back', () => {
    const r = run([pt(0, 20.41, 0.1), pt(1, 20.42, 1.6), pt(2, 20.43, 2.0), pt(3, 20.44, 2.4), pt(4, 20.45, 0.2), pt(5, 20.46, 1.8), pt(6, 20.47, 1.9)]);
    expect(r.alerts.map((a) => [a.kind, a.occurredAt])).toEqual([
      ['ROUTE_DEVIATION', at(2)],
      ['ROUTE_DEVIATION', at(6)],
    ]);
    expect(r.alerts[0]!.details).toMatchObject({ route: route.name, routeId: 'r1', offKm: 2 });
  });

  it('ignores a single stray fix and imprecise fixes', () => {
    const r = run([pt(0, 20.41, 0), pt(1, 20.42, 3), pt(2, 20.43, 0.1), pt(3, 20.44, 4, 900), pt(4, 20.45, 4, 900)]);
    expect(r.alerts).toEqual([]);
  });

  it('carries the count across checker runs', () => {
    const first = run([pt(0, 20.41, 1.7)]);
    expect(first.alerts).toEqual([]);
    const second = run([pt(1, 20.42, 1.8)], first.memory);
    expect(second.alerts.map((a) => a.kind)).toEqual(['ROUTE_DEVIATION']);
  });

  it('does nothing for a trip without a route', () => {
    expect(run([pt(0, 20.41, 5), pt(1, 20.42, 5), pt(2, 20.43, 5)], freshMemory(), null).alerts).toEqual([]);
  });
});
