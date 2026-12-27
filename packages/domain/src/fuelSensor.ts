/**
 * Fuel from the tracker (spec: telematics phase 4d).
 *
 * Some trackers report the tank level, as litres or as a percentage. From a run of such readings
 * this works out when the tank was filled, when the level fell faster than an engine could burn
 * it while the truck stood still, and how much fuel the journey used.
 *
 * Everything here is for a person to check. A float sensor swings on slopes and when the truck
 * brakes, so a sudden drop is a reason to look, not proof that fuel was taken. Nothing here
 * changes a fuel entry, an expense or a settlement.
 */
import { distanceMetres } from './alerts.js';

export interface FuelReadingPoint {
  ts: string;
  lat: number;
  lng: number;
  speed?: number | null;
  fuelLitres?: number | null;
  fuelLevelPct?: number | null;
  odometerKm?: number | null;
}

/** A change smaller than this many litres is sensor noise, not an event. */
export const FUEL_EVENT_MIN_LITRES = 15;
/** ...or this share of the tank, whichever is larger. Also the threshold, in points, for percent-only readings. */
export const FUEL_EVENT_MIN_TANK_PCT = 8;
/** A fill or a sudden drop happens within this long. */
export const FUEL_EVENT_WINDOW_MINUTES = 30;
/** The truck counts as standing if it moved less than this between the readings. */
export const FUEL_STANDING_METRES = 300;
/** The longest stretch one fuel report covers. */
export const FUEL_MAX_HOURS = 7 * 24;
/** Mileage is only worked out over at least this much fuel and distance. */
export const FUEL_MIN_LITRES_FOR_MILEAGE = 5;
export const FUEL_MIN_KM_FOR_MILEAGE = 20;

export interface FuelEvent {
  at: string;
  until: string;
  /** Level before and after, in the report's unit. */
  from: number;
  to: number;
  amount: number;
  lat: number;
  lng: number;
}

export interface FuelReport {
  /** False when the source sent no fuel readings in the period. */
  hasData: boolean;
  /** PERCENT when the readings are percentages and the tank size is not known. */
  unit: 'LITRES' | 'PERCENT';
  readings: number;
  from: string | null;
  to: string | null;
  startLevel: number | null;
  endLevel: number | null;
  fills: FuelEvent[];
  /** Falls too fast for the engine while the truck stood still. To be checked by a person. */
  drops: FuelEvent[];
  /** Fuel the engine used: start + fills - sudden drops - end. Null for percent-only readings. */
  usedLitres: number | null;
  /** From the odometer when the tracker sends it, else the GPS distance passed in. */
  distanceKm: number | null;
  distanceFrom: 'ODOMETER' | 'GPS' | null;
  kmPerLitre: number | null;
  /** The level over time, thinned for drawing. */
  series: Array<{ ts: string; level: number }>;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const median3 = (a: number, b: number, c: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));

/**
 * `tankLitres` turns percentages into litres; without it percent readings are reported as
 * percent and no litres or mileage are claimed. `gpsKm` is used when there is no odometer.
 */
export function analyseFuel(points: FuelReadingPoint[], tankLitres: number | null | undefined, gpsKm?: number | null): FuelReport {
  const sorted = [...points].sort((a, b) => a.ts.localeCompare(b.ts));
  const hasLitres = sorted.some((p) => typeof p.fuelLitres === 'number');
  const hasPct = sorted.some((p) => typeof p.fuelLevelPct === 'number');
  const unit: FuelReport['unit'] = hasLitres || (hasPct && tankLitres) ? 'LITRES' : 'PERCENT';
  const levelOf = (p: FuelReadingPoint): number | null => {
    if (hasLitres) return typeof p.fuelLitres === 'number' ? p.fuelLitres : null;
    if (typeof p.fuelLevelPct !== 'number') return null;
    return tankLitres ? (p.fuelLevelPct * tankLitres) / 100 : p.fuelLevelPct;
  };
  const raw = sorted.map((p) => ({ p, level: levelOf(p) })).filter((r): r is { p: FuelReadingPoint; level: number } => r.level !== null && r.level >= 0);
  const empty: FuelReport = { hasData: false, unit, readings: 0, from: null, to: null, startLevel: null, endLevel: null, fills: [], drops: [], usedLitres: null, distanceKm: null, distanceFrom: null, kmPerLitre: null, series: [] };
  if (raw.length < 2) return { ...empty, readings: raw.length };

  // A single wild reading (slosh on a bump) is taken out by the middle value of three.
  const r = raw.map((x, i) => ({ ...x, level: i === 0 || i === raw.length - 1 ? x.level : median3(raw[i - 1]!.level, x.level, raw[i + 1]!.level) }));
  const threshold = unit === 'LITRES' ? Math.max(FUEL_EVENT_MIN_LITRES, tankLitres ? (tankLitres * FUEL_EVENT_MIN_TANK_PCT) / 100 : 0) : FUEL_EVENT_MIN_TANK_PCT;
  const windowMs = FUEL_EVENT_WINDOW_MINUTES * 60_000;

  const fills: FuelEvent[] = [];
  const drops: FuelEvent[] = [];
  const event = (i: number, j: number): FuelEvent => ({ at: r[i]!.p.ts, until: r[j]!.p.ts, from: round1(r[i]!.level), to: round1(r[j]!.level), amount: round1(Math.abs(r[j]!.level - r[i]!.level)), lat: r[j]!.p.lat, lng: r[j]!.p.lng });
  let i = 0;
  while (i < r.length - 1) {
    const t0 = Date.parse(r[i]!.p.ts);
    let top = i;
    let bottom = i;
    let standing = true;
    for (let j = i + 1; j < r.length && Date.parse(r[j]!.p.ts) - t0 <= windowMs; j++) {
      if (r[j]!.level > r[top]!.level) top = j;
      // A fall only counts while the truck has stayed where it was since reading i.
      const moved = distanceMetres(r[i]!.p.lat, r[i]!.p.lng, r[j]!.p.lat, r[j]!.p.lng) > FUEL_STANDING_METRES || (r[j]!.p.speed ?? 0) >= 10;
      if (moved) standing = false;
      if (standing && r[j]!.level < r[bottom]!.level) bottom = j;
    }
    // The event runs from the turning point, not from wherever the scan began: fuel burnt on
    // the way to the pump is not part of the fill.
    const turn = (to: number, lowest: boolean) => {
      let k = i;
      for (let j = i + 1; j < to; j++) if (lowest ? r[j]!.level <= r[k]!.level : r[j]!.level >= r[k]!.level) k = j; // the last reading before the change
      return k;
    };
    if (r[top]!.level - r[i]!.level >= threshold) {
      fills.push(event(turn(top, true), top));
      i = top;
    } else if (r[i]!.level - r[bottom]!.level >= threshold) {
      drops.push(event(turn(bottom, false), bottom));
      i = bottom;
    } else {
      i++;
    }
  }

  const start = r[0]!.level;
  const end = r.at(-1)!.level;
  const sum = (e: FuelEvent[]) => e.reduce((a, x) => a + x.amount, 0);
  const usedLitres = unit === 'LITRES' ? Math.max(0, round1(start + sum(fills) - sum(drops) - end)) : null;

  const odo = sorted.filter((p) => typeof p.odometerKm === 'number').map((p) => p.odometerKm as number);
  const odoKm = odo.length >= 2 ? odo.at(-1)! - odo[0]! : null;
  const distanceKm = odoKm !== null && odoKm >= 0 ? round1(odoKm) : gpsKm != null ? round1(gpsKm) : null;
  const distanceFrom: FuelReport['distanceFrom'] = odoKm !== null && odoKm >= 0 ? 'ODOMETER' : gpsKm != null ? 'GPS' : null;
  const kmPerLitre = usedLitres !== null && distanceKm !== null && usedLitres >= FUEL_MIN_LITRES_FOR_MILEAGE && distanceKm >= FUEL_MIN_KM_FOR_MILEAGE ? Math.round((distanceKm / usedLitres) * 100) / 100 : null;

  const step = Math.max(1, Math.ceil(r.length / 240));
  const series = r.filter((_, k) => k % step === 0 || k === r.length - 1).map((x) => ({ ts: x.p.ts, level: round1(x.level) }));

  return { hasData: true, unit, readings: r.length, from: r[0]!.p.ts, to: r.at(-1)!.p.ts, startLevel: round1(start), endLevel: round1(end), fills, drops, usedLitres, distanceKm, distanceFrom, kmPerLitre, series };
}

/** How far the tank readings and a recorded fuel entry may differ before it is worth a look. */
export const FUEL_ENTRY_MATCH_MINUTES = 90;
export const FUEL_ENTRY_TOLERANCE_LITRES = 10;

export interface RecordedFill {
  id: string;
  filledAt: string;
  litres: number;
}

/** Pairs each fill the sensor saw with the fuel entry recorded nearest to it in time. */
export function matchFills(fills: FuelEvent[], entries: RecordedFill[]) {
  const used = new Set<string>();
  const matched = fills.map((f) => {
    const near = entries
      .filter((e) => !used.has(e.id) && Math.abs(Date.parse(e.filledAt) - Date.parse(f.at)) <= FUEL_ENTRY_MATCH_MINUTES * 60_000)
      .sort((a, b) => Math.abs(Date.parse(a.filledAt) - Date.parse(f.at)) - Math.abs(Date.parse(b.filledAt) - Date.parse(f.at)))[0];
    if (!near) return { ...f, entry: null };
    used.add(near.id);
    const difference = round1(near.litres - f.amount);
    return { ...f, entry: { id: near.id, litres: near.litres, differenceLitres: difference, withinTolerance: Math.abs(difference) <= FUEL_ENTRY_TOLERANCE_LITRES } };
  });
  return { fills: matched, unmatchedEntries: entries.filter((e) => !used.has(e.id)) };
}
