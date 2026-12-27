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

/** A drawn boundary has between this many corners. */
export const POLYGON_MIN_CORNERS = 3;
export const POLYGON_MAX_CORNERS = 50;
/** The largest drawn place, across. */
export const POLYGON_MAX_KM = 100;

export const GEOFENCE_PURPOSES = ['DEPOT', 'CUSTOMER_SITE', 'FUEL_STATION', 'CHECKPOINT', 'NO_GO', 'OTHER'] as const;
export type GeofencePurpose = (typeof GEOFENCE_PURPOSES)[number];

export const ALERT_KINDS = ['GEOFENCE_ENTER', 'GEOFENCE_EXIT', 'OVERSPEED', 'STOPPAGE', 'NO_SIGNAL', 'ROUTE_DEVIATION', 'SOS', 'BREAKDOWN', 'IDLING', 'DELAYED', 'UNPLANNED_MOVEMENT', 'FUEL_DROP', 'POWER_CUT'] as const;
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
export const ALERT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'CLOSED'] as const;
/** How an alert ended, chosen by the person who closes it. */
export const ALERT_OUTCOMES = ['RESOLVED', 'FALSE_ALARM', 'NO_ACTION_NEEDED'] as const;
export type AlertOutcome = (typeof ALERT_OUTCOMES)[number];
export const ALERT_OUTCOME_LABEL: Record<AlertOutcome, string> = { RESOLVED: 'Dealt with', FALSE_ALARM: 'False alarm', NO_ACTION_NEEDED: 'Nothing needed doing' };

/** How urgently an alert needs someone. Worked out from the alert, so every screen agrees. */
export const ALERT_SEVERITIES = ['CRITICAL', 'WARNING', 'INFO'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];
export const ALERT_SEVERITY_LABEL: Record<AlertSeverity, string> = { CRITICAL: 'Act now', WARNING: 'Needs a look', INFO: 'For information' };

export function alertSeverity(kind: AlertKind, details: Record<string, unknown> = {}): AlertSeverity {
  switch (kind) {
    case 'SOS':
    case 'BREAKDOWN':
      return 'CRITICAL';
    case 'GEOFENCE_ENTER':
      // Driving into a no-go area is not the same as arriving at the depot.
      return details.purpose === 'NO_GO' ? 'CRITICAL' : 'INFO';
    case 'OVERSPEED':
    case 'ROUTE_DEVIATION':
    case 'NO_SIGNAL':
    case 'STOPPAGE':
    case 'DELAYED':
    case 'UNPLANNED_MOVEMENT':
    case 'FUEL_DROP':
    case 'POWER_CUT':
      return 'WARNING';
    case 'GEOFENCE_EXIT':
    case 'IDLING':
      return 'INFO';
  }
}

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
  /** The boundary's corners as [longitude, latitude], in order. Left out or null for a circle. */
  shape: z.array(z.tuple([lng, lat])).min(POLYGON_MIN_CORNERS).max(POLYGON_MAX_CORNERS).nullable().optional(),
  alertOnEnter: z.boolean(),
  alertOnExit: z.boolean(),
});
export type GeofenceInput = z.infer<typeof geofenceSchema>;

export const alertSettingsSchema = z.object({
  overspeedKmph: z.number().int().min(20).max(150).nullable(),
  stoppageMinutes: z.number().int().min(5).max(24 * 60).nullable(),
  noSignalMinutes: z.number().int().min(10).max(24 * 60).nullable(),
  /** Standing with the engine on. Left out keeps what was set; null switches it off. */
  idlingMinutes: z.number().int().min(5).max(12 * 60).nullable().optional(),
  /** Minutes past a delivery's expected time before the trip counts as late. */
  delayMinutes: z.number().int().min(15).max(24 * 60).nullable().optional(),
  /** Alert when a truck that is not on any trip is driven. */
  unplannedMovement: z.boolean().optional(),
  /** A sudden fall in the tank while the truck stands still. Left out keeps what was set. */
  fuelDropAlert: z.boolean().optional(),
  /** The tracker reports that it has lost its power feed. */
  powerCutAlert: z.boolean().optional(),
});
export type AlertSettings = z.infer<typeof alertSettingsSchema>;
/** New companies start with these; each can be switched off (null). */
export const DEFAULT_ALERT_SETTINGS: AlertSettings = { overspeedKmph: 80, stoppageMinutes: 30, noSignalMinutes: 60, idlingMinutes: 15, delayMinutes: 60, unplannedMovement: false, fuelDropAlert: true, powerCutAlert: true };

/** At or below this many volts the tracker has lost its feed from the truck's battery. */
export const POWER_CUT_VOLTS = 5;
/** The feed counts as back once it reads at least this. */
export const POWER_BACK_VOLTS = 9;

/** A truck must be driven this fast, for this long, before it counts as being on the move. */
export const UNPLANNED_MOVE_KMPH = 10;
export const UNPLANNED_MOVE_MINUTES = 5;
/** After an unplanned-movement alert, the truck must stand this long before another can be raised. */
export const UNPLANNED_MOVE_REST_MINUTES = 30;

export interface Fence {
  id: string;
  name: string;
  purpose: GeofencePurpose;
  lat: number;
  lng: number;
  radiusMetres: number;
  shape?: LngLat[] | null;
  alertOnEnter: boolean;
  alertOnExit: boolean;
}

export interface TrackPoint {
  ts: string; // device time, ISO
  lat: number;
  lng: number;
  speed?: number | null; // km/h
  accuracy?: number | null; // metres
  /** Left out or null when the source does not report it. */
  ignition?: boolean | null;
  /** The truck battery's voltage as the tracker sees it; left out when not reported. */
  batteryVolts?: number | null;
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
  /** When the truck entered each place it is in now (absent in older memories). */
  insideSince?: Record<string, string>;
  /** Standing with the engine on since (absent in older memories). */
  idleSince?: string | null;
  idleAlerted?: boolean;
  /** Driven without a trip since (absent in older memories). */
  movingSince?: string | null;
  moveAlerted?: boolean;
  /** The tracker's power feed is cut (absent in older memories). */
  powerCut?: boolean;
  /** End of the last sudden fuel fall already reported, so one fall is one alert. */
  fuelDropUntil?: string;
}

/** A truck arriving at or leaving a marked place: recorded for every place, alert or not. */
export type VisitEvent =
  | { type: 'ENTER'; geofenceId: string; at: string }
  /** enteredAt is null for a truck that was already inside when visits began to be recorded. */
  | { type: 'EXIT'; geofenceId: string; at: string; enteredAt: string | null };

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

/** Whether a point is inside a ring of corners (ray casting; the ring need not be closed). */
export function pointInPolygon(point: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Whether a position is in a marked place. With a margin, a position just outside the edge
 * still counts as inside, so GPS wobble at the gate does not read as leaving.
 */
export function insideFence(pLat: number, pLng: number, f: Pick<Fence, 'lat' | 'lng' | 'radiusMetres' | 'shape'>, marginMetres = 0): boolean {
  if (!f.shape || f.shape.length < POLYGON_MIN_CORNERS) return distanceMetres(pLat, pLng, f.lat, f.lng) <= f.radiusMetres + marginMetres;
  if (pointInPolygon([pLng, pLat], f.shape)) return true;
  return marginMetres > 0 && distanceToLineMetres([pLng, pLat], [...f.shape, f.shape[0]!]) <= marginMetres;
}

/** The middle of a drawn shape and the distance to its farthest corner, kept beside it. */
export function shapeCentre(shape: LngLat[]): { lat: number; lng: number; radiusMetres: number } {
  const lng0 = shape.reduce((a, c) => a + c[0], 0) / shape.length;
  const lat0 = shape.reduce((a, c) => a + c[1], 0) / shape.length;
  const radiusMetres = Math.max(...shape.map((c) => distanceMetres(lat0, lng0, c[1], c[0])));
  return { lat: Math.round(lat0 * 1e6) / 1e6, lng: Math.round(lng0 * 1e6) / 1e6, radiusMetres: Math.max(50, Math.ceil(radiusMetres)) };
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
  /** Whether the truck is assigned to a trip that is under way, at any stage. Left out = unknown. */
  engaged?: boolean;
}): { alerts: RaisedAlert[]; memory: TruckMemory; visits: VisitEvent[] } {
  const { vehicleId, fences, settings, now, onTrip } = input;
  const m: TruckMemory = { ...input.memory, inside: [...input.memory.inside], insideSince: { ...(input.memory.insideSince ?? {}) } };
  const alerts: RaisedAlert[] = [];
  const visits: VisitEvent[] = [];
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
        const wasIn = m.inside.includes(f.id);
        if (!wasIn && insideFence(p.lat, p.lng, f)) {
          m.inside.push(f.id);
          m.insideSince![f.id] = p.ts;
          visits.push({ type: 'ENTER', geofenceId: f.id, at: p.ts });
          if (f.alertOnEnter || f.purpose === 'NO_GO') raise('GEOFENCE_ENTER', p.ts, p, f.id, { geofence: f.name, purpose: f.purpose });
        } else if (wasIn && !insideFence(p.lat, p.lng, f, EXIT_MARGIN_METRES)) {
          m.inside = m.inside.filter((id) => id !== f.id);
          visits.push({ type: 'EXIT', geofenceId: f.id, at: p.ts, enteredAt: m.insideSince![f.id] ?? null });
          delete m.insideSince![f.id];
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
    // Driven without a trip: steady driving, not a shunt in the yard. One alert until the truck
    // has rested or is put on a trip.
    if (settings.unplannedMovement && input.engaged === false) {
      if (speed !== null && speed >= UNPLANNED_MOVE_KMPH) {
        m.movingSince ??= p.ts;
        if (!m.moveAlerted && minutesBetween(m.movingSince, p.ts) >= UNPLANNED_MOVE_MINUTES) {
          m.moveAlerted = true;
          raise('UNPLANNED_MOVEMENT', m.movingSince, p, null, { speedKmph: Math.round(speed) });
        }
      } else if (speed !== null && speed < STILL_KMPH) {
        m.movingSince = null;
        if (m.moveAlerted && m.stillSince && minutesBetween(m.stillSince, p.ts) >= UNPLANNED_MOVE_REST_MINUTES) m.moveAlerted = false;
      }
    } else if (m.movingSince || m.moveAlerted) {
      m.movingSince = null;
      m.moveAlerted = false;
    }

    // Power feed: a tracker that reads next to nothing from the truck's battery has been
    // unplugged or the battery has been taken off. One alert until the feed is back.
    if (settings.powerCutAlert !== false && typeof p.batteryVolts === 'number') {
      if (!m.powerCut && p.batteryVolts <= POWER_CUT_VOLTS) {
        m.powerCut = true;
        raise('POWER_CUT', p.ts, p, null, { volts: Math.round(p.batteryVolts * 10) / 10 });
      } else if (m.powerCut && p.batteryVolts >= POWER_BACK_VOLTS) {
        m.powerCut = false;
      }
    }

    // Idling: standing with the engine on, wherever the truck is. Only a source that reports
    // ignition can say so; one alert per spell.
    if (p.ignition === true && speed !== null && speed < STILL_KMPH) {
      m.idleSince ??= p.ts;
    } else if (p.ignition === false || (speed !== null && speed >= STILL_KMPH)) {
      m.idleSince = null;
      m.idleAlerted = false;
    }
    const idleLimit = settings.idlingMinutes ?? null;
    if (idleLimit !== null && m.idleSince && !m.idleAlerted && minutesBetween(m.idleSince, p.ts) >= idleLimit) {
      m.idleAlerted = true;
      raise('IDLING', m.idleSince, p, null, { minutes: Math.round(minutesBetween(m.idleSince, p.ts)), limitMinutes: idleLimit });
    }
    m.lastTs = p.ts;
  }

  // Silence: only for trucks on a trip, and once per silence.
  if (settings.noSignalMinutes !== null && onTrip && m.lastTs && !m.noSignalAlerted && minutesBetween(m.lastTs, now) >= settings.noSignalMinutes) {
    m.noSignalAlerted = true;
    raise('NO_SIGNAL', m.lastTs, null, null, { silentMinutes: Math.round(minutesBetween(m.lastTs, now)) });
  }
  return { alerts, memory: m, visits };
}

/** A delivery stop the truck has not reached yet. */
export interface PendingDelivery {
  tripId: string;
  stopId: string;
  stopName: string;
  vehicleId: string;
  plannedAt: string;
}

const IST = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

/**
 * Deliveries that are past their expected time by more than the allowance. A trip is late against
 * what was promised, whatever the GPS says, so this does not need a position.
 */
export function lateDeliveries(pending: PendingDelivery[], delayMinutes: number | null | undefined, now: string): Array<RaisedAlert & { tripId: string; vehicleId: string }> {
  if (delayMinutes === null || delayMinutes === undefined) return [];
  return pending
    .filter((d) => minutesBetween(d.plannedAt, now) >= delayMinutes)
    .map((d) => ({
      kind: 'DELAYED' as const,
      occurredAt: new Date(Date.parse(d.plannedAt) + delayMinutes * 60_000).toISOString(),
      lat: null,
      lng: null,
      geofenceId: null,
      details: { stop: d.stopName, stopId: d.stopId, expected: IST.format(new Date(d.plannedAt)), plannedAt: d.plannedAt },
      dedupKey: `DELAYED:${d.tripId}:${d.stopId}:${d.plannedAt}`,
      tripId: d.tripId,
      vehicleId: d.vehicleId,
    }));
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
    case 'DELAYED':
      return `Late for delivery at ${details.stop}: expected ${details.expected}`;
    case 'UNPLANNED_MOVEMENT':
      return `Being driven without a trip (${details.speedKmph} km/h)`;
    case 'FUEL_DROP':
      return `Fuel level fell by ${details.amount}${details.unit === 'PERCENT' ? ' percent' : ' litres'} in ${details.minutes} minutes while standing`;
    case 'POWER_CUT':
      return `Tracker lost its power feed (${details.volts} V)`;
    case 'IDLING':
      return `Engine running while standing for ${details.minutes} minutes`;
    case 'SOS':
      return `SOS from ${details.driver}${details.phone ? ` (${details.phone})` : ''}${details.note ? `: ${details.note}` : ''}`;
    case 'BREAKDOWN':
      return `Breakdown reported by ${details.driver}${details.phone ? ` (${details.phone})` : ''}${details.note ? `: ${details.note}` : ''}`;
  }
}
