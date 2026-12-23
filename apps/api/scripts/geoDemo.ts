/**
 * Local demo stand-in for place search and route planning. It never calls AWS: places come
 * from a short list of Odisha towns and sites, and routes are drawn as two or three gently
 * curved alternatives between the points, so the screens can be tried end to end offline.
 */
import { distanceMetres, type LngLat } from '@viking/domain';
import type { GeoProvider, RouteOption } from '../src/routes/geo.js';

const PLACES: Array<{ id: string; name: string; address: string; position: LngLat }> = [
  { id: 'demo-cuttack', name: 'Cuttack', address: 'Cuttack, Odisha', position: [85.8830, 20.4625] },
  { id: 'demo-bbsr', name: 'Bhubaneswar', address: 'Bhubaneswar, Khordha, Odisha', position: [85.8245, 20.2961] },
  { id: 'demo-paradip', name: 'Paradip Port', address: 'Paradip, Jagatsinghpur, Odisha', position: [86.6104, 20.2648] },
  { id: 'demo-talcher', name: 'Talcher', address: 'Talcher, Angul, Odisha', position: [85.2290, 20.9500] },
  { id: 'demo-angul', name: 'Angul', address: 'Angul, Odisha', position: [85.1018, 20.8400] },
  { id: 'demo-jharsuguda', name: 'Jharsuguda', address: 'Jharsuguda, Odisha', position: [84.0060, 21.8550] },
  { id: 'demo-sambalpur', name: 'Sambalpur', address: 'Sambalpur, Odisha', position: [83.9701, 21.4669] },
  { id: 'demo-rourkela', name: 'Rourkela', address: 'Rourkela, Sundargarh, Odisha', position: [84.8536, 22.2604] },
  { id: 'demo-puri', name: 'Puri', address: 'Puri, Odisha', position: [85.8312, 19.8135] },
  { id: 'demo-balasore', name: 'Balasore', address: 'Balasore, Odisha', position: [86.9330, 21.4934] },
  { id: 'demo-kalinganagar', name: 'Kalinganagar Industrial Complex', address: 'Jajpur, Odisha', position: [86.0800, 20.9600] },
  { id: 'demo-cuttack-depot', name: 'Jagatpur Industrial Estate', address: 'Jagatpur, Cuttack, Odisha', position: [85.9100, 20.4900] },
  { id: 'demo-khurda', name: 'Khurda Road', address: 'Khurda, Odisha', position: [85.6200, 20.1800] },
  { id: 'demo-kolkata', name: 'Kolkata Port', address: 'Kolkata, West Bengal', position: [88.3250, 22.5460] },
];

const ROADS = ['NH16', 'SH12', 'NH55', 'NH53', 'NH49'];

/** A curved line from a to b, bowed sideways by `bow` (a fraction of the distance). */
function bowed(a: LngLat, b: LngLat, bow: number, steps = 60): LngLat[] {
  const mid: LngLat = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const ctrl: LngLat = [mid[0] - (b[1] - a[1]) * bow, mid[1] + (b[0] - a[0]) * bow];
  const out: LngLat[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    // A small wiggle so the line looks like a road rather than a perfect arc.
    const wiggle = Math.sin(t * Math.PI * 6) * 0.004 * (1 - Math.abs(0.5 - t) * 2);
    out.push([u * u * a[0] + 2 * u * t * ctrl[0] + t * t * b[0] + wiggle, u * u * a[1] + 2 * u * t * ctrl[1] + t * t * b[1] - wiggle]);
  }
  return out;
}

const lengthKm = (line: LngLat[]) => line.slice(1).reduce((s, p, i) => s + distanceMetres(line[i]![1], line[i]![0], p[1], p[0]), 0) / 1000;

export const demoGeoProvider: GeoProvider = {
  async suggest(text) {
    const q = text.toLowerCase();
    return PLACES.filter((p) => p.name.toLowerCase().includes(q) || p.address.toLowerCase().includes(q))
      .slice(0, 6)
      .map((p) => ({ id: p.id, title: p.name, address: p.address }));
  },
  async place(id) {
    const p = PLACES.find((x) => x.id === id);
    return p ? { id: p.id, name: p.name, address: p.address, position: p.position } : null;
  },
  async routes(from, to, via) {
    const stops = [from, ...via, to];
    const shapes = via.length ? [0.08] : [0.06, -0.14, 0.22];
    const out: RouteOption[] = shapes.map((bow, k) => {
      const line: LngLat[] = [];
      for (let i = 1; i < stops.length; i++) line.push(...bowed(stops[i - 1]!, stops[i]!, bow).slice(i === 1 ? 0 : 1));
      const km = Math.round(lengthKm(line) * 1.08 * 10) / 10;
      return { line, distanceKm: km, durationMinutes: Math.round((km / (k === 0 ? 42 : 36)) * 60), roadLabel: ROADS[(Math.round(from[0] * 10) + k) % ROADS.length]! };
    });
    return out.sort((a, b) => a.durationMinutes - b.durationMinutes);
  },
};
