/**
 * What a truck did, worked out from its GPS points: how far it went, how long it was driving
 * and standing, and where it stopped. Pure, so the same figures come out on the server, in
 * tests and anywhere else.
 *
 * GPS is evidence, not proof. These figures are shown for a person to review; nothing here
 * changes a trip, raises a charge or says that goods were loaded or delivered.
 */
import { distanceMetres } from './alerts.js';
import { LOW_ACCURACY_METRES, MOVING_ABOVE_KMPH } from './tracking.js';

export interface JourneyPoint {
  ts: string;
  lat: number;
  lng: number;
  speed: number | null;
  accuracy: number | null;
  /** Left out or null when the source does not report it. */
  ignition?: boolean | null;
}

/** A truck cannot have covered the ground between two points faster than this: such a point is a GPS jump. */
export const JOURNEY_MAX_KMPH = 160;
/** Standing this long, in about one place, counts as a stop worth listing. */
export const JOURNEY_STOP_MINUTES = 5;
/** Longer than this between two points, GPS was silent: what happened in between is unknown. */
export const JOURNEY_GAP_MINUTES = 15;
/** A trip's journey is read at most this far back. */
export const JOURNEY_MAX_DAYS = 10;

export interface JourneyStop {
  from: string;
  to: string;
  minutes: number;
  lat: number;
  lng: number;
}

export interface JourneySummary {
  /** First and last point used; null when there were none. */
  from: string | null;
  to: string | null;
  /** Distance along the points. Where GPS was silent the straight line is counted, so this is a minimum. */
  distanceKm: number;
  drivingMinutes: number;
  stoppedMinutes: number;
  /** Standing with the engine on. Null when the source never reported ignition. */
  idleMinutes: number | null;
  /** Time between points more than JOURNEY_GAP_MINUTES apart. */
  silentMinutes: number;
  maxSpeedKmph: number | null;
  /** Average speed while moving. */
  averageMovingKmph: number | null;
  stops: JourneyStop[];
  pointsUsed: number;
  /** Rough fixes and impossible jumps left out. */
  pointsDropped: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function summariseJourney(raw: JourneyPoint[]): JourneySummary {
  const sorted = [...raw].sort((a, b) => a.ts.localeCompare(b.ts));
  const good: JourneyPoint[] = [];
  let dropped = 0;
  for (const p of sorted) {
    // A rough fix can be hundreds of metres out: it would add distance the truck never drove.
    if (p.accuracy !== null && p.accuracy > LOW_ACCURACY_METRES) {
      dropped++;
      continue;
    }
    const prev = good.at(-1);
    if (prev) {
      const hours = (Date.parse(p.ts) - Date.parse(prev.ts)) / 3_600_000;
      if (hours <= 0) {
        dropped++;
        continue;
      }
      const km = distanceMetres(prev.lat, prev.lng, p.lat, p.lng) / 1000;
      if (km / hours > JOURNEY_MAX_KMPH) {
        dropped++;
        continue;
      }
    }
    good.push(p);
  }

  let metres = 0;
  let drivingMs = 0;
  let stoppedMs = 0;
  let idleMs = 0;
  let silentMs = 0;
  let maxSpeed: number | null = null;
  const ignitionKnown = good.some((p) => typeof p.ignition === 'boolean');
  const stops: JourneyStop[] = [];
  let standing: { from: JourneyPoint; to: JourneyPoint } | null = null;
  const closeStop = () => {
    if (!standing) return;
    const minutes = (Date.parse(standing.to.ts) - Date.parse(standing.from.ts)) / 60_000;
    if (minutes >= JOURNEY_STOP_MINUTES) stops.push({ from: standing.from.ts, to: standing.to.ts, minutes: Math.round(minutes), lat: standing.from.lat, lng: standing.from.lng });
    standing = null;
  };

  for (let i = 1; i < good.length; i++) {
    const a = good[i - 1]!;
    const b = good[i]!;
    const ms = Date.parse(b.ts) - Date.parse(a.ts);
    const d = distanceMetres(a.lat, a.lng, b.lat, b.lng);
    const kmph = d / 1000 / (ms / 3_600_000);
    if (b.speed !== null && b.speed <= JOURNEY_MAX_KMPH) maxSpeed = Math.max(maxSpeed ?? 0, b.speed);
    if (ms > JOURNEY_GAP_MINUTES * 60_000) {
      // GPS was silent. The truck got from a to b somehow; how, and how long it stood, is not known.
      silentMs += ms;
      metres += d;
      closeStop();
      continue;
    }
    if (kmph > MOVING_ABOVE_KMPH) {
      metres += d;
      drivingMs += ms;
      closeStop();
    } else {
      stoppedMs += ms;
      if (b.ignition === true) idleMs += ms;
      standing = standing ? { from: standing.from, to: b } : { from: a, to: b };
    }
  }
  closeStop();

  const distanceKm = metres / 1000;
  return {
    from: good[0]?.ts ?? null,
    to: good.at(-1)?.ts ?? null,
    distanceKm: round1(distanceKm),
    drivingMinutes: Math.round(drivingMs / 60_000),
    stoppedMinutes: Math.round(stoppedMs / 60_000),
    idleMinutes: ignitionKnown ? Math.round(idleMs / 60_000) : null,
    silentMinutes: Math.round(silentMs / 60_000),
    maxSpeedKmph: maxSpeed === null ? null : Math.round(maxSpeed),
    averageMovingKmph: drivingMs > 0 ? Math.round(distanceKm / (drivingMs / 3_600_000)) : null,
    stops,
    pointsUsed: good.length,
    pointsDropped: dropped,
  };
}

/** A lighter copy of the track for drawing and playback: evenly thinned, first and last kept. */
export function thinTrack<T>(points: T[], max = 1500): T[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]!);
}

/**
 * A rough arrival time for a trip on the road with a planned route: the planned distance still
 * to go, at the speed the truck has actually been making, kept within what a loaded truck does.
 * Null when there is nothing to base it on.
 */
export function roughEta(
  input: { plannedKm: number | null; travelledKm: number; averageMovingKmph: number | null },
  nowMs = Date.now(),
): { remainingKm: number; minutes: number; at: string } | null {
  if (input.plannedKm === null || input.plannedKm <= 0) return null;
  const remainingKm = Math.max(0, input.plannedKm - input.travelledKm);
  const kmph = Math.min(60, Math.max(20, input.averageMovingKmph ?? 35));
  const minutes = Math.round((remainingKm / kmph) * 60);
  return { remainingKm: round1(remainingKm), minutes, at: new Date(nowMs + minutes * 60_000).toISOString() };
}
