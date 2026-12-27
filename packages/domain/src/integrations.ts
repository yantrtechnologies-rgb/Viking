import { z } from 'zod';
import { POLL_INTERVAL_MAX_SECONDS, POLL_INTERVAL_MIN_SECONDS } from './telematics.js';

/**
 * GPS integrations: connect any telematics source that is not a directly registered
 * tracker. A provider either pushes positions to a Viking webhook (PUSH_WEBHOOK) or Viking
 * polls the provider's API every minute (PULL_API). Both use the same field mapping, so
 * any JSON shape can be read without code changes, and the mapping can be previewed
 * against a sample payload before it goes live.
 */

/** SIMULATED: no outside provider at all; the fetcher invents positions (see telematics.ts). */
export const INTEGRATION_KINDS = ['PUSH_WEBHOOK', 'PULL_API', 'SIMULATED'] as const;
export const IDENTIFIER_TYPES = ['REGISTRATION', 'CHASSIS', 'DEVICE_ID'] as const;
export const TIME_FORMATS = ['ISO', 'EPOCH_SECONDS', 'EPOCH_MILLIS'] as const;
export const SPEED_UNITS = ['KMH', 'KNOTS', 'MPS'] as const;

export const fieldMappingSchema = z.object({
  /** Dot path to the array of positions in the payload; empty when the payload is one position. */
  itemsPath: z.string().trim().max(120).default(''),
  identifierPath: z.string().trim().min(1).max(120),
  identifierType: z.enum(IDENTIFIER_TYPES).default('REGISTRATION'),
  latPath: z.string().trim().min(1).max(120),
  lngPath: z.string().trim().min(1).max(120),
  timePath: z.string().trim().min(1).max(120),
  timeFormat: z.enum(TIME_FORMATS).default('ISO'),
  speedPath: z.string().trim().max(120).optional(),
  speedUnit: z.enum(SPEED_UNITS).default('KMH'),
  headingPath: z.string().trim().max(120).optional(),
  accuracyPath: z.string().trim().max(120).optional(),
  ignitionPath: z.string().trim().max(120).optional(),
  // Vehicle telemetry, for providers that send it. Each is read only when its path is given.
  odometerPath: z.string().trim().max(120).optional(),
  /** Kilometres unless the provider reports metres. */
  odometerUnit: z.enum(['KM', 'M']).optional(),
  /** Fuel as a percentage of the tank. */
  fuelLevelPath: z.string().trim().max(120).optional(),
  /** Fuel as litres. */
  fuelLitresPath: z.string().trim().max(120).optional(),
  rpmPath: z.string().trim().max(120).optional(),
  engineTempPath: z.string().trim().max(120).optional(),
  batteryVoltsPath: z.string().trim().max(120).optional(),
  engineHoursPath: z.string().trim().max(120).optional(),
  /** For a webhook: refuse calls that are not signed (see webhookSignature.ts). */
  signedOnly: z.boolean().optional(),
});
export type FieldMapping = z.infer<typeof fieldMappingSchema>;

export const pullConfigSchema = z.object({
  url: z
    .url()
    .refine((u) => u.startsWith('https://'), 'Use an https:// address')
    .refine((u) => !/^https:\/\/(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(u), 'Private network addresses are not allowed'),
  method: z.enum(['GET', 'POST']).default('GET'),
  /** Header that carries the secret, e.g. Authorization or x-api-key. */
  authHeader: z.string().trim().min(1).max(60).default('Authorization'),
  /** Prefix before the secret in that header, e.g. "Bearer ". */
  authPrefix: z.string().max(20).default(''),
  body: z.string().max(4000).optional(),
  /** How often Viking asks, within what the provider allows. */
  everySeconds: z.number().int().min(POLL_INTERVAL_MIN_SECONDS).max(POLL_INTERVAL_MAX_SECONDS).default(POLL_INTERVAL_MIN_SECONDS),
});

/** Whether a webhook connection refuses calls that are not signed. Kept with the mapping. */
export const SIGNED_ONLY_KEY = 'signedOnly';

export const integrationSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    provider: z.string().trim().min(2).max(40), // preset key, e.g. TATA_FLEET_EDGE, GENERIC_WEBHOOK
    kind: z.enum(INTEGRATION_KINDS),
    /** Not needed for the simulated provider, which has its own. */
    mapping: fieldMappingSchema.optional(),
    pull: pullConfigSchema.optional(),
    /** API key or token for PULL_API; write-only, encrypted before storage. */
    secret: z.string().min(4).max(4000).optional(),
    /** Only for operators: attach the integration to one fleet owner's trucks. */
    fleetOwnerId: z.uuid().optional(),
  })
  .refine((i) => i.kind !== 'PULL_API' || (i.pull && i.secret), {
    message: 'A polled API needs its address and API key',
    path: ['pull'],
  })
  .refine((i) => i.kind === 'SIMULATED' || i.mapping, { message: 'Say which fields hold the truck, position and time', path: ['mapping'] });

/** Changing a connection: the kind and provider stay; a new key replaces the old one and is never shown again. */
export const integrationUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  mapping: fieldMappingSchema.optional(),
  pull: pullConfigSchema.optional(),
  secret: z.string().min(4).max(4000).optional(),
  version: z.number().int().min(1),
});
export type IntegrationUpdate = z.infer<typeof integrationUpdateSchema>;
export type IntegrationInput = z.infer<typeof integrationSchema>;

/** Starting points shown in the UI. Field paths are placeholders to confirm against the provider's documentation. */
export const INTEGRATION_PRESETS: Record<
  string,
  { label: string; kind: (typeof INTEGRATION_KINDS)[number]; help: string; mapping: Partial<FieldMapping> }
> = {
  TATA_FLEET_EDGE: {
    label: 'Tata Motors Fleet Edge (factory telematics on Tata trucks)',
    kind: 'PULL_API',
    help:
      'Tata trucks report to Tata\u2019s Fleet Edge cloud. Ask Tata Motors (your dealer or Fleet Edge support) for API access to your fleet\u2019s vehicle locations, then enter the address, key and field names from their documentation. Trucks are matched by registration number.',
    mapping: { identifierType: 'REGISTRATION', timeFormat: 'ISO', speedUnit: 'KMH' },
  },
  AIS140_VIA_GATEWAY: {
    label: 'AIS-140 tracker (government-mandated VLTD) through a gateway',
    kind: 'PUSH_WEBHOOK',
    help:
      'AIS-140 trackers speak a TCP protocol. Point the tracker\u2019s secondary server at a protocol gateway (for example a Traccar server, or your device vendor\u2019s platform) and have the gateway post positions here. Trucks are matched by IMEI.',
    mapping: { identifierType: 'DEVICE_ID', timeFormat: 'ISO', speedUnit: 'KMH' },
  },
  VENDOR_PLATFORM_WEBHOOK: {
    label: 'GPS vendor platform that can send webhooks',
    kind: 'PUSH_WEBHOOK',
    help: 'Many tracking platforms can forward each position to a URL. Paste the Viking address and token into the platform, then map its fields here.',
    mapping: { identifierType: 'REGISTRATION', timeFormat: 'ISO', speedUnit: 'KMH' },
  },
  VENDOR_PLATFORM_API: {
    label: 'GPS vendor platform with a REST API',
    kind: 'PULL_API',
    help: 'Viking calls the platform\u2019s live-location API every minute with your API key and reads the fields you map here.',
    mapping: { identifierType: 'REGISTRATION', timeFormat: 'ISO', speedUnit: 'KMH' },
  },
};

// ------------------------------------------------------------------ mapping engine
/** Reads a dot path such as "data.vehicles" or "gps.lat" (array indexes allowed: "items.0.lat"). */
export function getPath(obj: unknown, path: string | undefined): unknown {
  if (!path) return obj;
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export function normaliseIdentifier(type: (typeof IDENTIFIER_TYPES)[number], value: string): string {
  return type === 'DEVICE_ID' ? value.trim() : value.replace(/[\s-]/g, '').toUpperCase();
}

export interface MappedPosition {
  identifier: string;
  point: {
    ts: number;
    lat: number;
    lng: number;
    speed?: number;
    heading?: number;
    accuracy?: number;
    ignition?: boolean;
    odometerKm?: number;
    fuelLevelPct?: number;
    fuelLitres?: number;
    engineRpm?: number;
    engineTempC?: number;
    batteryVolts?: number;
    engineHours?: number;
  };
}

export interface MappingResult {
  positions: MappedPosition[];
  errors: Array<{ index: number; reason: string }>;
}

const toNumber = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** Applies a field mapping to a provider payload. Pure: shared by ingestion and the UI preview. */
export function applyMapping(payload: unknown, m: FieldMapping): MappingResult {
  const root = m.itemsPath ? getPath(payload, m.itemsPath) : payload;
  const items = Array.isArray(root) ? root : root !== undefined ? [root] : [];
  const positions: MappedPosition[] = [];
  const errors: MappingResult['errors'] = [];
  items.slice(0, 2000).forEach((item, index) => {
    const id = getPath(item, m.identifierPath);
    const lat = toNumber(getPath(item, m.latPath));
    const lng = toNumber(getPath(item, m.lngPath));
    const rawTime = getPath(item, m.timePath);
    if (id === undefined || id === null || String(id).trim() === '') return errors.push({ index, reason: `no value at ${m.identifierPath}` });
    if (lat === undefined || lng === undefined) return errors.push({ index, reason: 'latitude or longitude missing' });
    let ts: number;
    if (m.timeFormat === 'ISO') ts = Date.parse(String(rawTime));
    else {
      const n = toNumber(rawTime);
      ts = n === undefined ? NaN : m.timeFormat === 'EPOCH_SECONDS' ? n * 1000 : n;
    }
    if (!Number.isFinite(ts)) return errors.push({ index, reason: `unreadable time at ${m.timePath}` });
    const speedRaw = toNumber(getPath(item, m.speedPath));
    const speed = speedRaw === undefined ? undefined : m.speedUnit === 'KNOTS' ? speedRaw * 1.852 : m.speedUnit === 'MPS' ? speedRaw * 3.6 : speedRaw;
    const ign = getPath(item, m.ignitionPath);
    const odometer = toNumber(getPath(item, m.odometerPath));
    positions.push({
      identifier: normaliseIdentifier(m.identifierType, String(id)),
      point: {
        ts,
        lat,
        lng,
        speed,
        heading: toNumber(getPath(item, m.headingPath)),
        accuracy: toNumber(getPath(item, m.accuracyPath)),
        ignition: typeof ign === 'boolean' ? ign : ign === 1 || ign === '1' || ign === 'ON' ? true : ign === 0 || ign === '0' || ign === 'OFF' ? false : undefined,
        // A missing or unreadable value stays missing; it is never turned into 0.
        odometerKm: odometer === undefined ? undefined : m.odometerUnit === 'M' ? odometer / 1000 : odometer,
        fuelLevelPct: toNumber(getPath(item, m.fuelLevelPath)),
        fuelLitres: toNumber(getPath(item, m.fuelLitresPath)),
        engineRpm: toNumber(getPath(item, m.rpmPath)),
        engineTempC: toNumber(getPath(item, m.engineTempPath)),
        batteryVolts: toNumber(getPath(item, m.batteryVoltsPath)),
        engineHours: toNumber(getPath(item, m.engineHoursPath)),
      },
    });
  });
  return { positions, errors };
}

/** DynamoDB keys for integration and vehicle-index items (tracking table). */
export const integrationKeys = {
  /** All integrations share one partition so the poller can list them in a single query. */
  integration: (id: string) => ({ pk: 'INTEGRATION', sk: id }),
  /** Lookup from an external identifier to a Viking vehicle. */
  vehicleIndex: (tenantId: string, type: (typeof IDENTIFIER_TYPES)[number], value: string) => ({
    pk: `T#${tenantId}`,
    sk: `IDX#${type}#${normaliseIdentifier(type, value)}`,
  }),
};
