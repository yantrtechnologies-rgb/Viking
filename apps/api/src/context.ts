import type { GeoProvider } from './routes/geo.js';
import type { Database } from '@viking/db';
import type { GpsPoint, Permission } from '@viking/domain';

/** Identity claims taken from the verified Cognito ID token (API Gateway JWT authorizer). */
export interface Claims {
  sub: string;
  email?: string;
  /** The sign-in service has confirmed the person controls this address. */
  emailVerified?: boolean;
  tenantId?: string;
  groups: string[];
  /** The account has an authenticator app (TOTP) set up, so every sign-in used it. */
  mfa?: boolean;
}

export interface Principal {
  sub: string;
  platformAdmin: boolean;
  /** Present for tenant users; absent for a platform admin acting at platform level. */
  tenantId: string | null;
  userId: string | null;
  /** Set when the user logs in for a fleet owner (vendor portal). */
  fleetOwnerId: string | null;
  permissions: ReadonlySet<Permission>;
  /** The account must set up two-step sign-in before it can do anything but read its profile. */
  mfaRequired?: boolean;
}

export interface OutboxPublisher {
  publish(events: Array<{ id: string; tenantId: string; type: string; payload: unknown }>): Promise<void>;
}

/** Latest known position of a vehicle (DynamoDB vehicle-state item). */
export interface VehiclePosition {
  vehicleId: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  deviceTs: string;
  receivedAt: string;
  source: 'DEVICE' | 'PHONE' | 'SIMULATED';
  deviceId: string | null;
  ownerId: string | null;
  /** Null when the source does not report it. */
  ignition?: boolean | null;
  /** The last value known for each; null means the source has never supplied it. */
  telemetry?: VehicleTelemetry;
}

export interface VehicleTelemetry {
  odometerKm: number | null;
  fuelLevelPct: number | null;
  fuelLitres: number | null;
  engineRpm: number | null;
  engineTempC: number | null;
  batteryVolts: number | null;
  engineHours: number | null;
  faultCodes: string[] | null;
  /** When these were last reported. */
  at: string | null;
}

export interface TrailPoint {
  ts: string;
  lat: number;
  lng: number;
  speed: number | null;
  accuracy: number | null;
  source: 'DEVICE' | 'PHONE' | 'SIMULATED';
  /** Null or left out when the source does not report it. */
  ignition?: boolean | null;
  fuelLitres?: number | null;
  fuelLevelPct?: number | null;
  odometerKm?: number | null;
  batteryVolts?: number | null;
}

/** Read side of GPS telemetry; DynamoDB in AWS, in-memory in tests. */
export interface TrackingStore {
  positions(tenantId: string): Promise<VehiclePosition[]>;
  trail(tenantId: string, vehicleId: string, fromIso: string, toIso: string): Promise<TrailPoint[]>;
  /**
   * Stops live-map pushes to screens that are already open: one person's, or the whole
   * company's when no user is named. Called when access is taken away; the screen must
   * connect again, and the connect check decides afresh. Returns how many were dropped.
   */
  dropLive?(tenantId: string, userId?: string): Promise<number>;
}

/** Cuts open live-map connections after access changed. The change itself already stands, so a failure here is logged, not raised. */
export async function dropLiveConnections(deps: { tracking?: TrackingStore }, tenantId: string, userId?: string): Promise<void> {
  try {
    await deps.tracking?.dropLive?.(tenantId, userId);
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'could not drop live connections', tenantId, userId, err: String(err) }));
  }
}

/** Photos, signatures and documents in S3, reached with short-lived signed URLs only. */
export interface EvidenceStore {
  uploadUrl(key: string, contentType: string, sizeBytes: number): Promise<string>;
  downloadUrl(key: string): Promise<string>;
}

/** Driver PINs (DynamoDB in AWS, in-memory in tests). Keyed by the hidden login address. */
export interface DriverPinStore {
  /** Sets a new PIN hash and clears the phone tie and any lock. */
  setPin(login: string, pinHash: string): Promise<void>;
}

/** What the WhatsApp sender reported for a message (kept outside the database). */
export interface NotificationResult {
  state: 'SENT' | 'FAILED';
  error?: string;
  at: string;
}

export interface NotificationChannel {
  /** The WhatsApp number messages come from, for display. */
  sender: string | null;
  /** False until the number is registered with WhatsApp and linked; nothing is sent before that. */
  connected: boolean;
  /** The address alert emails come from; null when email is not set up. */
  emailFrom?: string | null;
  results(tenantId: string, ids: string[]): Promise<Map<string, NotificationResult>>;
}

export interface Deps {
  db: Database;
  notifications?: NotificationChannel;
  /** Refuse accounts with sensitive permissions until they use two-step sign-in. */
  enforceMfa?: boolean;
  evidence?: EvidenceStore;
  tracking?: TrackingStore;
  /** PEM public key used to seal provider API keys (the private half lives only with the poller). */
  sealKey?: string;
  /** Last ingestion result for an integration, from the tracking table. */
  integrationHealth?: (integrationId: string) => Promise<unknown>;
  /** "Test now" and the sync log, both kept by the ingestion side. */
  integrationControl?: {
    requestTest(integrationId: string): Promise<void>;
    syncLog(integrationId: string): Promise<unknown[]>;
  };
  /** The in-app assistant: off until a model is chosen for it. */
  assistant?: { enabled: boolean };
  /** Extracts verified claims from the request; null means unauthenticated. */
  getClaims: (raw: unknown) => Claims | null;
  outbox?: OutboxPublisher;
  driverPins?: DriverPinStore;
  /** Place search and route planning (a stand-in locally; its own function in AWS). */
  geo?: GeoProvider;
  /** Writes phone GPS fixes like a tracker's (DynamoDB in AWS, in-memory in tests). */
  phoneGps?: (target: { tenantId: string; vehicleId: string; ownerId: string | null; userId: string }, points: GpsPoint[]) => Promise<{ stored: number; duplicates: number; rejected: number }>;
}

export type AppEnv = {
  Variables: {
    principal: Principal;
    deps: Deps;
  };
};

export const PLATFORM_ADMIN_GROUP = 'platform-admin';
