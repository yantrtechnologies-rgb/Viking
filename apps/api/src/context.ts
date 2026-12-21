import type { Database } from '@viking/db';
import type { Permission } from '@viking/domain';

/** Identity claims taken from the verified Cognito ID token (API Gateway JWT authorizer). */
export interface Claims {
  sub: string;
  email?: string;
  tenantId?: string;
  groups: string[];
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
  source: 'DEVICE' | 'PHONE';
  deviceId: string | null;
  ownerId: string | null;
}

export interface TrailPoint {
  ts: string;
  lat: number;
  lng: number;
  speed: number | null;
  accuracy: number | null;
  source: 'DEVICE' | 'PHONE';
}

/** Read side of GPS telemetry; DynamoDB in AWS, in-memory in tests. */
export interface TrackingStore {
  positions(tenantId: string): Promise<VehiclePosition[]>;
  trail(tenantId: string, vehicleId: string, fromIso: string, toIso: string): Promise<TrailPoint[]>;
}

export interface Deps {
  db: Database;
  tracking?: TrackingStore;
  /** Extracts verified claims from the request; null means unauthenticated. */
  getClaims: (raw: unknown) => Claims | null;
  outbox?: OutboxPublisher;
}

export type AppEnv = {
  Variables: {
    principal: Principal;
    deps: Deps;
  };
};

export const PLATFORM_ADMIN_GROUP = 'platform-admin';
