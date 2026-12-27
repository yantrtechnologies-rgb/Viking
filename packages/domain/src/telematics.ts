/**
 * The telematics provider catalogue and the rules every provider adapter shares: what each
 * provider can supply, when a failing connection is tried again, and the simulated provider's
 * positions. Pure: used by the fetcher (outside the VPC), the API and the web app alike.
 */

/** Everything Viking's one telemetry format can carry. A provider declares which of these it supplies. */
export const TELEMETRY_FIELDS = [
  'POSITION',
  'SPEED',
  'HEADING',
  'IGNITION',
  'ODOMETER',
  'FUEL_LEVEL',
  'ENGINE_DATA',
  'BATTERY_VOLTAGE',
  'FAULT_CODES',
] as const;
export type TelemetryField = (typeof TELEMETRY_FIELDS)[number];

export const TELEMETRY_FIELD_LABEL: Record<TelemetryField, string> = {
  POSITION: 'Position',
  SPEED: 'Speed',
  HEADING: 'Direction',
  IGNITION: 'Ignition on or off',
  ODOMETER: 'Odometer',
  FUEL_LEVEL: 'Fuel level',
  ENGINE_DATA: 'Engine speed, temperature and hours',
  BATTERY_VOLTAGE: 'Battery voltage',
  FAULT_CODES: 'Fault codes',
};

export type ProviderSource = 'OEM' | 'VENDOR' | 'HARDWARE' | 'PHONE' | 'SIMULATED';
export type ProviderAccess =
  /** Works today with what the customer already has. */
  | 'READY'
  /** The provider must first grant the customer (or Xolnet) API access; Viking then connects through the generic adapter until a dedicated one is written against their documents. */
  | 'NEEDS_PROVIDER_ACCESS';

export interface ProviderEntry {
  label: string;
  source: ProviderSource;
  /** How positions reach Viking. */
  kind: 'PULL_API' | 'PUSH_WEBHOOK' | 'SIMULATED' | 'DEVICE' | 'PHONE';
  access: ProviderAccess;
  /** Which adapter handles it. */
  adapter: 'GENERIC_API' | 'GENERIC_WEBHOOK' | 'SIMULATED' | 'DEVICE_HTTP' | 'MOBILE_GPS';
  /**
   * What Viking reads from this provider today. For providers on the generic adapter this is
   * what the field mapping can carry, not what the provider could supply in principle.
   */
  supplies: TelemetryField[];
  help: string;
  /** Which truck identifier the provider usually reports. */
  matchBy?: 'REGISTRATION' | 'CHASSIS' | 'DEVICE_ID';
}

/** What the field mapping can carry. A provider supplies each only if it sends it and the field is mapped. */
const MAPPED: TelemetryField[] = ['POSITION', 'SPEED', 'HEADING', 'IGNITION', 'ODOMETER', 'FUEL_LEVEL', 'ENGINE_DATA', 'BATTERY_VOLTAGE'];
const NEEDS_ACCESS = (who: string) =>
  `${who} decides whether to give API access to your fleet\u2019s data, and on what terms. Ask them for their API documents and a key. Viking then connects with the address, key and field names from those documents. Viking never signs in to their website on your behalf.`;

/** Keys are stored on each connection (gps_integration.provider), so they are never renamed. */
export const PROVIDER_CATALOGUE: Record<string, ProviderEntry> = {
  TATA_FLEET_EDGE: {
    label: 'Tata Motors Fleet Edge',
    source: 'OEM',
    kind: 'PULL_API',
    access: 'NEEDS_PROVIDER_ACCESS',
    adapter: 'GENERIC_API',
    supplies: MAPPED,
    matchBy: 'REGISTRATION',
    help: `Factory telematics on Tata trucks. ${NEEDS_ACCESS('Tata Motors (your dealer or Fleet Edge support)')}`,
  },
  ASHOK_LEYLAND_IALERT: {
    label: 'Ashok Leyland i-Alert',
    source: 'OEM',
    kind: 'PULL_API',
    access: 'NEEDS_PROVIDER_ACCESS',
    adapter: 'GENERIC_API',
    supplies: MAPPED,
    matchBy: 'REGISTRATION',
    help: `Factory telematics on Ashok Leyland trucks. ${NEEDS_ACCESS('Ashok Leyland')}`,
  },
  BHARATBENZ: {
    label: 'BharatBenz telematics',
    source: 'OEM',
    kind: 'PULL_API',
    access: 'NEEDS_PROVIDER_ACCESS',
    adapter: 'GENERIC_API',
    supplies: MAPPED,
    matchBy: 'REGISTRATION',
    help: `Factory telematics on BharatBenz trucks. ${NEEDS_ACCESS('Daimler India Commercial Vehicles')}`,
  },
  EICHER: {
    label: 'Eicher telematics',
    source: 'OEM',
    kind: 'PULL_API',
    access: 'NEEDS_PROVIDER_ACCESS',
    adapter: 'GENERIC_API',
    supplies: MAPPED,
    matchBy: 'REGISTRATION',
    help: `Factory telematics on Eicher trucks. ${NEEDS_ACCESS('VE Commercial Vehicles')}`,
  },
  FLEETX: {
    label: 'Fleetx',
    source: 'VENDOR',
    kind: 'PULL_API',
    access: 'NEEDS_PROVIDER_ACCESS',
    adapter: 'GENERIC_API',
    supplies: MAPPED,
    matchBy: 'REGISTRATION',
    help: `A tracking platform. ${NEEDS_ACCESS('Fleetx')}`,
  },
  WHEELSEYE: {
    label: 'WheelsEye',
    source: 'VENDOR',
    kind: 'PULL_API',
    access: 'NEEDS_PROVIDER_ACCESS',
    adapter: 'GENERIC_API',
    supplies: MAPPED,
    matchBy: 'REGISTRATION',
    help: `A tracking platform. ${NEEDS_ACCESS('WheelsEye')}`,
  },
  VENDOR_PLATFORM_API: {
    label: 'Another GPS provider with an API',
    source: 'VENDOR',
    kind: 'PULL_API',
    access: 'READY',
    adapter: 'GENERIC_API',
    supplies: MAPPED,
    matchBy: 'REGISTRATION',
    help: 'Viking calls the provider\u2019s live-location address on a schedule with your API key and reads the fields you map here.',
  },
  VENDOR_PLATFORM_WEBHOOK: {
    label: 'Another GPS provider that can send to a web address',
    source: 'VENDOR',
    kind: 'PUSH_WEBHOOK',
    access: 'READY',
    adapter: 'GENERIC_WEBHOOK',
    supplies: MAPPED,
    matchBy: 'REGISTRATION',
    help: 'Many tracking platforms can forward each position to a web address. Paste the Viking address and token into the platform, then map its fields here.',
  },
  AIS140_VIA_GATEWAY: {
    label: 'AIS-140 tracker, through your vendor\u2019s platform',
    source: 'HARDWARE',
    kind: 'PUSH_WEBHOOK',
    access: 'READY',
    adapter: 'GENERIC_WEBHOOK',
    supplies: MAPPED,
    matchBy: 'DEVICE_ID',
    help: 'AIS-140 trackers do not speak HTTPS themselves. Ask the tracker vendor to forward positions from their platform to the Viking address and token. Trucks are matched by IMEI.',
  },
  SIMULATED: {
    label: 'Simulated provider (made-up positions, for trying Viking)',
    source: 'SIMULATED',
    kind: 'SIMULATED',
    access: 'READY',
    adapter: 'SIMULATED',
    supplies: ['POSITION', 'SPEED', 'HEADING', 'IGNITION'],
    matchBy: 'REGISTRATION',
    help: 'Invents positions for trucks that have no real tracker reporting, so the map, alerts and trips can be tried before a real provider is connected. The positions are not real and are labelled as simulated wherever they appear.',
  },
};

/** Sources that do not need a connection: listed so the catalogue is complete. */
export const BUILT_IN_SOURCES: Record<string, ProviderEntry> = {
  DEVICE_HTTP: {
    label: 'Tracker that can send over HTTPS',
    source: 'HARDWARE',
    kind: 'DEVICE',
    access: 'READY',
    adapter: 'DEVICE_HTTP',
    supplies: ['POSITION', 'SPEED', 'HEADING', 'IGNITION', 'ODOMETER', 'FUEL_LEVEL', 'ENGINE_DATA', 'BATTERY_VOLTAGE'],
    matchBy: 'DEVICE_ID',
    help: 'Registered on the truck\u2019s own page. Viking accepts the OsmAnd, Traccar-forward and Viking JSON formats over HTTPS only; it runs no TCP or UDP listener.',
  },
  MOBILE_GPS: {
    label: 'Driver\u2019s phone',
    source: 'PHONE',
    kind: 'PHONE',
    access: 'READY',
    adapter: 'MOBILE_GPS',
    supplies: ['POSITION', 'SPEED'],
    help: 'The Viking driver app reports while it is open on screen during a trip, and gives way to a tracker that has reported in the last ten minutes.',
  },
};

export const providerEntry = (key: string): ProviderEntry | undefined => PROVIDER_CATALOGUE[key] ?? BUILT_IN_SOURCES[key];

/** What the screens show for a field: never a made-up value. */
export const suppliesField = (key: string, field: TelemetryField): boolean => providerEntry(key)?.supplies.includes(field) ?? false;

// ------------------------------------------------------------------ connection health and retry

export const CONNECTION_STATES = ['OK', 'FAILING', 'AUTH_FAILED', 'RATE_LIMITED'] as const;
export type ConnectionState = (typeof CONNECTION_STATES)[number];

export const POLL_INTERVAL_MIN_SECONDS = 60;
export const POLL_INTERVAL_MAX_SECONDS = 3600;
/** A failing provider is retried after 1, 2, 4 ... minutes, never more than an hour apart. */
export const BACKOFF_BASE_SECONDS = 60;
export const BACKOFF_MAX_SECONDS = 3600;
/** A refused key will not start working by itself: check back rarely until someone fixes it. */
export const AUTH_FAILED_RETRY_SECONDS = 900;
export const SYNC_LOG_DAYS = 14;

/** What an HTTP answer from a provider means for the connection. */
export function classifyHttpFailure(status: number): Exclude<ConnectionState, 'OK'> {
  if (status === 401 || status === 403) return 'AUTH_FAILED';
  if (status === 429) return 'RATE_LIMITED';
  return 'FAILING';
}

/** Seconds to wait before the next try, given how many tries in a row have now failed. */
export function backoffSeconds(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 0;
  return Math.min(BACKOFF_MAX_SECONDS, BACKOFF_BASE_SECONDS * 2 ** Math.min(consecutiveFailures - 1, 10));
}

/** "Retry-After: 120" or an HTTP date; anything unreadable is ignored. */
export function retryAfterSeconds(header: string | null | undefined, nowMs = Date.now()): number | undefined {
  if (!header) return undefined;
  const n = Number(header);
  if (Number.isFinite(n) && n >= 0) return Math.min(BACKOFF_MAX_SECONDS, Math.ceil(n));
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, Math.min(BACKOFF_MAX_SECONDS, Math.ceil((at - nowMs) / 1000))) : undefined;
}

export interface RetryPlan {
  state: ConnectionState;
  failures: number;
  /** ISO time before which the fetcher leaves this connection alone; null means on the next round. */
  nextAttemptAt: string | null;
}

/** After a failed try: how the connection is marked and when it is tried again. */
export function planAfterFailure(
  kind: Exclude<ConnectionState, 'OK'>,
  previousFailures: number,
  opts: { retryAfter?: number; nowMs?: number } = {},
): RetryPlan {
  const now = opts.nowMs ?? Date.now();
  const failures = previousFailures + 1;
  const wait =
    kind === 'AUTH_FAILED'
      ? AUTH_FAILED_RETRY_SECONDS
      : kind === 'RATE_LIMITED'
        ? Math.max(opts.retryAfter ?? 0, backoffSeconds(failures))
        : backoffSeconds(failures);
  return { state: kind, failures, nextAttemptAt: new Date(now + wait * 1000).toISOString() };
}

/** Whether the fetcher should call this connection on this round. */
export function pollDue(
  c: { everySeconds?: number | null; lastRunAt?: string | null; nextAttemptAt?: string | null; testRequestedAt?: string | null; testedAt?: string | null },
  nowMs = Date.now(),
): boolean {
  // "Test now" always goes through, once.
  if (c.testRequestedAt && (!c.testedAt || c.testedAt < c.testRequestedAt)) return true;
  if (c.nextAttemptAt && Date.parse(c.nextAttemptAt) > nowMs) return false;
  const every = Math.max(POLL_INTERVAL_MIN_SECONDS, Math.min(POLL_INTERVAL_MAX_SECONDS, c.everySeconds ?? POLL_INTERVAL_MIN_SECONDS));
  if (!c.lastRunAt) return true;
  // The fetcher wakes once a minute, give or take a few seconds: do not skip a round over that.
  return nowMs - Date.parse(c.lastRunAt) >= every * 1000 - 5000;
}

// ------------------------------------------------------------------ simulated provider

/** Towns the simulated provider drives around; a truck keeps the same one. */
const SIM_TOWNS: Array<[number, number]> = [
  [20.2961, 85.8245], // Bhubaneswar
  [20.4625, 85.883], // Cuttack
  [21.4669, 83.9812], // Sambalpur
  [22.2604, 84.8536], // Rourkela
  [20.8444, 85.1511], // Angul
  [21.4942, 86.9317], // Balasore
];

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface SimulatedPosition {
  registrationNo: string;
  lat: number;
  lng: number;
  time: string;
  speedKmph: number;
  heading: number;
  ignition: boolean;
  /** A made-up tank level: it falls through a six-hour cycle and is filled at the start of the next. */
  fuelLevelPct: number;
}

/**
 * A made-up position for a truck at a moment: it circles its town, about 6 km across, once
 * every 40 minutes, and parks with the ignition off for a quarter of every hour. The same
 * truck and time always give the same answer, so repeated fetches agree.
 */
export function simulatedPosition(registrationNo: string, nowMs: number): SimulatedPosition {
  const h = hash(registrationNo);
  const [baseLat, baseLng] = SIM_TOWNS[h % SIM_TOWNS.length]!;
  const lapMs = 40 * 60_000;
  const offset = (h % 1000) / 1000;
  const minuteOfHour = Math.floor(nowMs / 60_000 + (h % 60)) % 60;
  const parked = minuteOfHour >= 45;
  // While parked the truck holds the point it reached at minute 45.
  const movingMs = parked ? nowMs - (minuteOfHour - 45) * 60_000 - (nowMs % 60_000) : nowMs;
  const angle = 2 * Math.PI * (((movingMs % lapMs) / lapMs + offset) % 1);
  const radiusKm = 2 + (h % 5) * 0.4;
  const lat = baseLat + (radiusKm / 111) * Math.sin(angle);
  const lng = baseLng + (radiusKm / (111 * Math.cos((baseLat * Math.PI) / 180))) * Math.cos(angle);
  // Heading is the direction of travel round the circle (0 = north, clockwise).
  const heading = (((Math.atan2(-Math.sin(angle), Math.cos(angle)) * 180) / Math.PI) + 360) % 360;
  return {
    registrationNo,
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    time: new Date(nowMs).toISOString(),
    speedKmph: parked ? 0 : Math.round((2 * Math.PI * radiusKm) / (lapMs / 3_600_000)),
    heading: Math.round(heading),
    ignition: !parked,
    fuelLevelPct: Math.round((90 - 60 * (((nowMs + (h % 360) * 60_000) % (6 * 3_600_000)) / (6 * 3_600_000))) * 10) / 10,
  };
}

/** The shape the simulated provider answers in, and the mapping that reads it. */
export const SIMULATED_MAPPING = {
  itemsPath: 'vehicles',
  identifierPath: 'registrationNo',
  identifierType: 'REGISTRATION',
  latPath: 'lat',
  lngPath: 'lng',
  timePath: 'time',
  timeFormat: 'ISO',
  speedPath: 'speedKmph',
  speedUnit: 'KMH',
  headingPath: 'heading',
  ignitionPath: 'ignition',
  fuelLevelPath: 'fuelLevelPct',
} as const;

/** A real tracker that reported this recently is never overwritten by the simulated provider. */
export const SIMULATED_YIELDS_TO_REAL_MINUTES = 30;
