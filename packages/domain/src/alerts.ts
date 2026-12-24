/**
 * Geofences and alerts (spec Phase 2: geofences, alerts and notification engine).
 *
 * A checker runs every minute. For each truck it takes the GPS points that arrived since its
 * last run, in time order, and turns them into alerts using a small per-truck memory (which
 * geofences the truck is in, whether it is speeding or standing still). The rules here are
 * pure so they can be tested point by point.
 */
import { z } from 'zod';
import { LOW_ACCURACY_METRES } from './tracking.js';
import { OFF_ROUTE_FIXES, distanceToLineMetres, type LngLat } from './plannedRoutes.js';

export const GEOFENCE_PURPOSES = ['DEPOT', 'CUSTOMER_SITE', 'FUEL_STATION', 'CHECKPOINT', 'NO_GO', 'OTHER'] as const;
export type GeofencePurpose = (typeof GEOFENCE_PURPOSES)[number];

export const ALERT_KINDS = ['GEOFENCE_ENTER', 'GEOFENCE_EXIT', 'OVERSPEED', 'STOPPAGE', 'NO_SIGNAL', 'ROUTE_DEVIATION', 'SOS', 'BREAKDOWN'] as const;
/** Raised by the crew from the driver app, not by the GPS checker. */
export const EMERGENCY_KINDS = ['SOS', 'BREAKDOWN'] as const;
export const emergencySchema = z.object({
  tripId: z.uuid(),
  kind: z.enum(EMERGENCY_KINDS),
  note: z.string().trim().max(500).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_STATUSES = ['OPEN', 'ACKNOWLEDGED'] as const;

/** A truck must be this far outside the edge before it counts as having left (GPS jitter). */
export const EXIT_MARGIN_METRES = 50;
/** Speed below which a truck counts as standing still. */
export const STILL_KMPH = 3;
/** Speeding ends once the truck is this much below the limit, so one burst is one alert. */
export const OVERSPEED_RESET_KMPH = 5;
/** First run for a truck looks back this far. */
export const FIRST_LOOKBACK_MINUTES = 30;

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);

export const geofenceSchema = z.object({
  name: z.string().trim().min(1).max(120),
  purpose: z.enum(GEOFENCE_PURPOSES),
  customerId: z.uuid().nullable().optional(),
  lat,
  lng,
  radiusMetres: z.number().int().min(50).max(50_000),
  alertOnEnter: z.boolean(),
  alertOnExit: z.boolean(),
});
export type GeofenceInput = z.infer<typeof geofenceSchema>;

export const alertSettingsSchema = z.object({
  overspeedKmph: z.number().int().min(20).max(150).nullable(),
  stoppageMinutes: z.number().int().min(5).max(24 * 60).nullable(),
  noSignalMinutes: z.number().int().min(10).max(24 * 60).nullable(),
});
export type AlertSettings = z.infer<typeof alertSettingsSchema>;
/** New companies start with these; each can be switched off (null). */
export const DEFAULT_ALERT_SETTINGS: AlertSettings = { overspeedKmph: 80, stoppageMinutes: 30, noSignalMinutes: 60 };

export interface Fence {
  id: string;
  name: string;
  purpose: GeofencePurpose;
  lat: number;
  lng: number;
  radiusMetres: number;
  alertOnEnter: boolean;
  alertOnExit: boolean;
}

export interface TrackPoint {
  ts: string; // device time, ISO
  lat: number;
  lng: number;
  speed?: number | null; // km/h
  accuracy?: number | null; // metres
}

/** What the checker remembers about a truck between runs. */
export interface TruckMemory {
  lastTs: string | null;
  inside: string[]; // geofence ids
  overspeeding: boolean;
  stillSince: string | null;
  stoppageAlerted: boolean;
  noSignalAlerted: boolean;
  /** Precise fixes in a row outside the planned route's corridor (absent in older memories). */
  offRouteFixes?: number;
  offRoute?: boolean;
}

/** The route a truck on a trip is meant to follow. */
export interface RouteToFollow {
  id: string;
  name: string;
  line: LngLat[];
  corridorMetres: number;
}
export const freshMemory = (): TruckMemory => ({ lastTs: null, inside: [], overspeeding: false, stillSince: null, stoppageAlerted: false, noSignalAlerted: false });

export interface RaisedAlert {
  kind: AlertKind;
  occurredAt: string;
  lat: number | null;
  lng: number | null;
  geofenceId: string | null;
  details: Record<string, unknown>;
  /** Same alert from a re-run gets the same key, so it is stored once. */
  dedupKey: string;
}

/** Great-circle distance in metres. */
export function distanceMetres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const minutesBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 60_000;

/**
 * Runs one truck's new points (any order; sorted here) through the rules.
 * `onTrip` says whether the truck is on an active trip (silence only matters then).
 */
export function evaluateTruck(input: {
  vehicleId: string;
  memory: TruckMemory;
  points: TrackPoint[];
  fences: Fence[];
  settings: AlertSettings;
  now: string;
  onTrip: boolean;
  /** Only while the truck is on the road on a trip that has a route to follow. */
  route?: RouteToFollow | null;
}): { alerts: RaisedAlert[]; memory: TruckMemory } {
  const { vehicleId, fences, settings, now, onTrip } = input;
  const m: TruckMemory = { ...input.memory, inside: [...input.memory.inside] };
  const alerts: RaisedAlert[] = [];
  const raise = (kind: AlertKind, at: string, p: TrackPoint | null, geofenceId: string | null, details: Record<string, unknown>) =>
    alerts.push({ kind, occurredAt: at, lat: p?.lat ?? null, lng: p?.lng ?? null, geofenceId, details, dedupKey: `${kind}:${vehicleId}:${geofenceId ?? '-'}:${at}` });

  const points = input.points
    .filter((p) => !m.lastTs || p.ts > m.lastTs)
    .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));

  for (const p of points) {
    // A truck that was silent and reports again is no longer silent.
    m.noSignalAlerted = false;

    // Geofences: only fixes precise enough to place the truck.
    if ((p.accuracy ?? 0) <= LOW_ACCURACY_METRES) {
      for (const f of fences) {
        const d = distanceMetres(p.lat, p.lng, f.lat, f.lng);
        const wasIn = m.inside.includes(f.id);
        if (!wasIn && d <= f.radiusMetres) {
          m.inside.push(f.id);
          if (f.alertOnEnter || f.purpose === 'NO_GO') raise('GEOFENCE_ENTER', p.ts, p, f.id, { geofence: f.name, purpose: f.purpose });
        } else if (wasIn && d > f.radiusMetres + EXIT_MARGIN_METRES) {
          m.inside = m.inside.filter((id) => id !== f.id);
          if (f.alertOnExit) raise('GEOFENCE_EXIT', p.ts, p, f.id, { geofence: f.name, purpose: f.purpose });
        }
      }
    }

    // Planned route: two precise fixes in a row outside the corridor make one alert; the truck is
    // back once it is well inside again. Detours into known places (fuel, customer) are expected.
    if (input.route && (p.accuracy ?? 0) <= LOW_ACCURACY_METRES) {
      const off = distanceToLineMetres([p.lng, p.lat], input.route.line);
      if (off > input.route.corridorMetres && m.inside.length === 0) {
        m.offRouteFixes = (m.offRouteFixes ?? 0) + 1;
        if (!m.offRoute && m.offRouteFixes >= OFF_ROUTE_FIXES) {
          m.offRoute = true;
          raise('ROUTE_DEVIATION', p.ts, p, null, { route: input.route.name, routeId: input.route.id, offKm: Math.round(off / 100) / 10 });
        }
      } else if (off <= input.route.corridorMetres * 0.8) {
        m.offRouteFixes = 0;
        m.offRoute = false;
      }
    }

    const speed = p.speed ?? null;
    if (settings.overspeedKmph !== null && speed !== null) {
      if (!m.overspeeding && speed > settings.overspeedKmph) {
        m.overspeeding = true;
        raise('OVERSPEED', p.ts, p, null, { speedKmph: Math.round(speed), limitKmph: settings.overspeedKmph });
      } else if (m.overspeeding && speed <= settings.overspeedKmph - OVERSPEED_RESET_KMPH) {
        m.overspeeding = false;
      }
    }

    // Standing still: measured from the first still fix; ends when the truck moves.
    if (speed !== null && speed < STILL_KMPH) {
      m.stillSince ??= p.ts;
    } else if (speed !== null) {
      m.stillSince = null;
      m.stoppageAlerted = false;
    }
    if (
      settings.stoppageMinutes !== null &&
      m.stillSince &&
      !m.stoppageAlerted &&
      m.inside.length === 0 && // a stop at a depot, customer or fuel station is expected
      minutesBetween(m.stillSince, p.ts) >= settings.stoppageMinutes
    ) {
      m.stoppageAlerted = true;
      raise('STOPPAGE', m.stillSince, p, null, { minutes: Math.round(minutesBetween(m.stillSince, p.ts)) });
    }
    m.lastTs = p.ts;
  }

  // Silence: only for trucks on a trip, and once per silence.
  if (settings.noSignalMinutes !== null && onTrip && m.lastTs && !m.noSignalAlerted && minutesBetween(m.lastTs, now) >= settings.noSignalMinutes) {
    m.noSignalAlerted = true;
    raise('NO_SIGNAL', m.lastTs, null, null, { silentMinutes: Math.round(minutesBetween(m.lastTs, now)) });
  }
  return { alerts, memory: m };
}

/** Plain-language title for an alert, shared by the inbox and any notifications. */
export function describeAlert(kind: AlertKind, details: Record<string, unknown>): string {
  switch (kind) {
    case 'GEOFENCE_ENTER':
      return details.purpose === 'NO_GO' ? `Entered a no-go area: ${details.geofence}` : `Arrived at ${details.geofence}`;
    case 'GEOFENCE_EXIT':
      return `Left ${details.geofence}`;
    case 'OVERSPEED':
      return `Speeding: ${details.speedKmph} km/h (limit ${details.limitKmph})`;
    case 'STOPPAGE':
      return `Stopped for ${details.minutes} minutes away from known places`;
    case 'NO_SIGNAL':
      return `No GPS signal for ${details.silentMinutes} minutes during a trip`;
    case 'ROUTE_DEVIATION':
      return `Off the planned route (${details.route}), ${details.offKm} km away`;
    case 'SOS':
      return `SOS from ${details.driver}${details.phone ? ` (${details.phone})` : ''}${details.note ? `: ${details.note}` : ''}`;
    case 'BREAKDOWN':
      return `Breakdown reported by ${details.driver}${details.phone ? ` (${details.phone})` : ''}${details.note ? `: ${details.note}` : ''}`;
  }
}
