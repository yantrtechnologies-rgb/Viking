import { z } from 'zod';

/**
 * GPS tracking. Positions come from dedicated hardware on the trucks (primary) or, as a
 * fallback, a driver's phone during an active trip. Every stored point says where it came
 * from and how accurate it is, so the map never presents a stale or rough fix as live.
 */

/** How a registered tracker talks to Viking. TCP protocols arrive through a Traccar gateway. */
export const DEVICE_PROTOCOLS = ['OSMAND_HTTP', 'TRACCAR_FORWARD', 'VIKING_JSON'] as const;
export type DeviceProtocol = (typeof DEVICE_PROTOCOLS)[number];

/** What can be recorded about the tracker itself. All optional: nothing here is needed for it to report. */
const deviceDetailFields = {
  manufacturer: z.string().trim().max(60).optional(),
  model: z.string().trim().max(60).optional(),
  serialNo: z.string().trim().max(60).optional(),
  firmware: z.string().trim().max(40).optional(),
  simProvider: z.string().trim().max(40).optional(),
  simIccid: z.string().trim().regex(/^[0-9]{18,22}$/, 'A SIM number (ICCID) has 18 to 22 digits').optional(),
  installedOn: z.iso.date().optional(),
  /** How often the tracker is set to report, in seconds. */
  reportingSeconds: z.number().int().min(5).max(3600).optional(),
};
const nullable = <T extends Record<string, z.ZodType>>(shape: T) =>
  Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.nullable()])) as { [K in keyof T]: z.ZodNullable<T[K]> };

export const registerDeviceSchema = z.object({
  /** Usually the IMEI printed on the tracker; letters, digits, dash and underscore. */
  deviceId: z
    .string()
    .trim()
    .min(4)
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, 'letters, digits, dashes and underscores only'),
  protocol: z.enum(DEVICE_PROTOCOLS).default('OSMAND_HTTP'),
  label: z.string().trim().max(80).optional(),
  ...deviceDetailFields,
});

/** Changing what is recorded about a tracker. Its ID, protocol and truck are fixed: retire it and register again to change those. */
export const deviceDetailsSchema = z.object({ label: z.string().trim().max(80).nullable().optional(), ...nullable(deviceDetailFields) });

// ------------------------------------------------------------------ device lifecycle
/**
 * Where a registered tracker is in its life. (A provider connection has its own states:
 * see ConnectionState in telematics.ts for a refused key or a failing provider.)
 */
export const DEVICE_LIFECYCLE = ['IN_STOCK', 'PENDING_ACTIVATION', 'ACTIVE', 'STALE', 'OFFLINE', 'DECOMMISSIONED'] as const;
export type DeviceLifecycle = (typeof DEVICE_LIFECYCLE)[number];
export const DEVICE_LIFECYCLE_LABEL: Record<DeviceLifecycle, string> = {
  IN_STOCK: 'In stock, not fitted',
  PENDING_ACTIVATION: 'Waiting for its first position',
  ACTIVE: 'Reporting',
  STALE: 'Quiet',
  OFFLINE: 'Offline',
  DECOMMISSIONED: 'Retired',
};

export const DEVICE_STALE_MINUTES_DEFAULT = 15;
export const DEVICE_OFFLINE_MINUTES_DEFAULT = 60;
export const deviceThresholdsSchema = z
  .object({
    deviceStaleMinutes: z.number().int().min(1).max(1440),
    deviceOfflineMinutes: z.number().int().min(2).max(10080),
  })
  .refine((t) => t.deviceOfflineMinutes > t.deviceStaleMinutes, { message: 'Offline must be later than quiet', path: ['deviceOfflineMinutes'] });
export type DeviceThresholds = z.infer<typeof deviceThresholdsSchema>;

export function deviceLifecycle(
  d: { status: string; lastSeenAt: string | null },
  thresholds: DeviceThresholds = { deviceStaleMinutes: DEVICE_STALE_MINUTES_DEFAULT, deviceOfflineMinutes: DEVICE_OFFLINE_MINUTES_DEFAULT },
  nowMs = Date.now(),
): DeviceLifecycle {
  if (d.status === 'IN_STOCK') return 'IN_STOCK';
  if (d.status !== 'ACTIVE') return 'DECOMMISSIONED';
  if (!d.lastSeenAt) return 'PENDING_ACTIVATION';
  const quietMinutes = (nowMs - Date.parse(d.lastSeenAt)) / 60_000;
  if (quietMinutes >= thresholds.deviceOfflineMinutes) return 'OFFLINE';
  return quietMinutes >= thresholds.deviceStaleMinutes ? 'STALE' : 'ACTIVE';
}

// ------------------------------------------------------------------ consent to share a truck's position
export const dataConsentSchema = z.object({
  /** How the owner agreed, in the recorder's words: "Clause 9 of the lease dated 1 April 2026". */
  basis: z.string().trim().min(5).max(300),
});
export const dataConsentWithdrawSchema = z.object({ reason: z.string().trim().min(3).max(300) });

/**
 * Whether a company-wide provider connection may feed this truck. The company's own trucks
 * need nobody else's agreement; a fleet owner's truck needs a consent that has not been withdrawn.
 */
export const mayShareVehicleData = (v: { ownerId: string | null }, hasActiveConsent: boolean): boolean => v.ownerId === null || hasActiveConsent;

export const gpsPointSchema = z.object({
  /** Time the fix was taken on the device (ISO 8601 or epoch milliseconds). */
  ts: z.union([z.iso.datetime({ offset: true }), z.number().int().positive()]),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).optional(), // metres
  speed: z.number().min(0).max(400).optional(), // km/h
  heading: z.number().min(0).max(360).optional(),
  altitude: z.number().min(-500).max(9_000).optional(),
  battery: z.number().min(0).max(100).optional(),
  ignition: z.boolean().optional(),
  // Vehicle telemetry, kept when the source supplies it. Left out means "not supplied":
  // it is never stored or shown as zero.
  /** Total distance on the truck's own odometer, km. */
  odometerKm: z.number().min(0).max(10_000_000).optional(),
  /** Fuel in the tank as a share of the tank, 0 to 100. Not a volume. */
  fuelLevelPct: z.number().min(0).max(100).optional(),
  /** Fuel in the tank in litres, when the source reports a volume. */
  fuelLitres: z.number().min(0).max(2_000).optional(),
  engineRpm: z.number().min(0).max(10_000).optional(),
  engineTempC: z.number().min(-50).max(250).optional(),
  /** Vehicle or tracker supply voltage. */
  batteryVolts: z.number().min(0).max(60).optional(),
  engineHours: z.number().min(0).max(1_000_000).optional(),
  faultCodes: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
  /** Some trackers say when they have no satellite fix; such a point is not stored. */
  valid: z.boolean().optional(),
});

/** The telemetry values beyond position, in the order screens list them. */
export const TELEMETRY_VALUE_KEYS = ['odometerKm', 'fuelLevelPct', 'fuelLitres', 'engineRpm', 'engineTempC', 'batteryVolts', 'engineHours', 'faultCodes'] as const;
export type TelemetryValueKey = (typeof TELEMETRY_VALUE_KEYS)[number];

// ------------------------------------------------------------------ what a truck is doing
export const MOTION_STATES = ['MOVING', 'IDLING', 'PARKED', 'OFFLINE'] as const;
export type MotionState = (typeof MOTION_STATES)[number];
export const MOTION_LABEL: Record<MotionState, string> = { MOVING: 'Moving', IDLING: 'Idling', PARKED: 'Parked', OFFLINE: 'Offline' };
/** Below this a truck counts as standing: GPS speed wanders a little even when parked. */
export const MOVING_ABOVE_KMPH = 3;

/**
 * Moving, idling (standing with the engine on), parked, or offline (nothing heard for the
 * company's offline time). Idling needs the source to report ignition; without it a standing
 * truck is shown as parked, never guessed to be idling.
 */
export function motionState(
  p: { speed: number | null; ignition?: boolean | null; deviceTs: string },
  offlineMinutes = DEVICE_OFFLINE_MINUTES_DEFAULT,
  nowMs = Date.now(),
): MotionState {
  if (nowMs - Date.parse(p.deviceTs) >= offlineMinutes * 60_000) return 'OFFLINE';
  if ((p.speed ?? 0) > MOVING_ABOVE_KMPH) return 'MOVING';
  return p.ignition === true ? 'IDLING' : 'PARKED';
}
export type GpsPoint = z.infer<typeof gpsPointSchema>;

/** Batch envelope; each point is validated on its own so one bad fix does not sink the batch. */
export const gpsBatchSchema = z.object({ points: z.array(z.unknown()).min(1).max(100) });

/** Fixes worse than this are stored but never shown as a precise live position. */
export const LOW_ACCURACY_METRES = 200;
/** Positions older than this are "delayed", then "stale" (spec: never show stale as live). */
export const LIVE_SECONDS = 120;
export const DELAYED_SECONDS = 15 * 60;
/** Accept back-filled offline points up to this age; reject clock nonsense from the future. */
export const MAX_BACKFILL_DAYS = 7;
export const MAX_FUTURE_SECONDS = 300;
export const TELEMETRY_RETENTION_DAYS = 90;

export type Freshness = 'live' | 'delayed' | 'stale';
export function freshness(deviceTs: string, now = Date.now()): Freshness {
  const age = (now - new Date(deviceTs).getTime()) / 1000;
  return age <= LIVE_SECONDS ? 'live' : age <= DELAYED_SECONDS ? 'delayed' : 'stale';
}

export function toIso(ts: string | number): string {
  return new Date(typeof ts === 'number' ? ts : ts).toISOString();
}

/** Validates the time of a fix; returns a reason when it must be rejected. */
export function rejectReason(p: GpsPoint, now = Date.now()): string | null {
  const t = new Date(toIso(p.ts)).getTime();
  if (Number.isNaN(t)) return 'invalid time';
  if (t > now + MAX_FUTURE_SECONDS * 1000) return 'time is in the future';
  if (t < now - MAX_BACKFILL_DAYS * 86_400_000) return 'older than the back-fill window';
  if (p.lat === 0 && p.lng === 0) return 'no GPS fix (0,0)';
  if (p.valid === false) return 'the tracker reported no valid GPS fix';
  return null;
}

// ------------------------------------------------------------------ device payload formats
const num = (v: unknown): number | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/**
 * OsmAnd protocol (used by many trackers, the Traccar Client app and gateways):
 * id, lat, lon, timestamp (epoch seconds or ISO), speed (knots), bearing, altitude,
 * accuracy, batt. Sent as query parameters or a form body.
 */
const metresToKm = (m: number | undefined): number | undefined => (m === undefined ? undefined : Math.round(m) / 1000);
const inRange = (v: number | undefined, lo: number, hi: number): number | undefined => (v !== undefined && v >= lo && v <= hi ? v : undefined);

export function parseOsmAnd(params: Record<string, string | undefined>): { deviceId?: string; point: unknown } {
  const ts = params.timestamp;
  const tsNum = num(ts);
  return {
    deviceId: params.id ?? params.deviceid,
    point: {
      ts: tsNum !== undefined ? (tsNum < 1e12 ? tsNum * 1000 : tsNum) : (ts ?? Date.now()),
      lat: num(params.lat),
      lng: num(params.lon ?? params.lng),
      speed: num(params.speed) !== undefined ? num(params.speed)! * 1.852 : undefined,
      heading: num(params.bearing ?? params.heading),
      altitude: num(params.altitude),
      accuracy: num(params.accuracy ?? params.hdop),
      battery: num(params.batt ?? params.battery),
      odometerKm: num(params.odometer) !== undefined ? num(params.odometer)! / 1000 : undefined, // metres
      ignition: params.ignition === 'true' ? true : params.ignition === 'false' ? false : undefined,
      valid: params.valid === 'true' ? true : params.valid === 'false' ? false : undefined,
    },
  };
}

/**
 * Traccar position forwarding (forward.type=json): { position: {...}, device: {...} }.
 * Lets any of Traccar's 200+ TCP protocols (GT06, Teltonika, Queclink ...) feed Viking.
 */
export function parseTraccar(body: unknown): { deviceId?: string; point: unknown } {
  const b = (body ?? {}) as {
    position?: Record<string, unknown> & { attributes?: Record<string, unknown> };
    device?: { uniqueId?: string };
  };
  const p = b.position ?? {};
  const attrs = p.attributes ?? {};
  return {
    deviceId: b.device?.uniqueId,
    point: {
      ts: (p.fixTime as string) ?? (p.deviceTime as string),
      lat: num(p.latitude),
      lng: num(p.longitude),
      speed: num(p.speed) !== undefined ? num(p.speed)! * 1.852 : undefined, // knots
      heading: num(p.course),
      altitude: num(p.altitude),
      accuracy: num(p.accuracy) || undefined,
      battery: num(attrs.batteryLevel),
      ignition: typeof attrs.ignition === 'boolean' ? attrs.ignition : undefined,
      // Traccar's own attribute names; each is present only when the tracker reports it.
      odometerKm: metresToKm(num(attrs.odometer) ?? num(attrs.totalDistance)),
      fuelLevelPct: inRange(num(attrs.fuel), 0, 100),
      engineRpm: num(attrs.rpm),
      engineTempC: num(attrs.coolantTemp),
      batteryVolts: num(attrs.power) ?? num(attrs.battery),
      engineHours: num(attrs.hours) !== undefined ? num(attrs.hours)! / 3_600_000 : undefined, // milliseconds
      valid: typeof p.valid === 'boolean' ? p.valid : undefined,
    },
  };
}

// ------------------------------------------------------------------ DynamoDB keys
export const keys = {
  /** Registered device, looked up on every ingest call. */
  device: (deviceId: string) => ({ pk: `DEV#${deviceId}`, sk: 'META' }),
  /** Phone fallback: which truck a crew member is driving right now. */
  crewAssignment: (tenantId: string, email: string) => ({ pk: `T#${tenantId}`, sk: `A#${email.toLowerCase()}` }),
  telemetryPartition: (tenantId: string, vehicleId: string, isoTs: string) =>
    `T#${tenantId}#V#${vehicleId}#D#${isoTs.slice(0, 10)}`,
  vehicleState: (tenantId: string, vehicleId: string) => ({ pk: `T#${tenantId}`, sk: `V#${vehicleId}` }),
  connection: (tenantId: string, connectionId: string) => ({ pk: `T#${tenantId}`, sk: `C#${connectionId}` }),
};
