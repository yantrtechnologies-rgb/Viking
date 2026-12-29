import type { Permission } from '@viking/domain';

export interface Me {
  sub: string;
  platformAdmin: boolean;
  tenantId: string | null;
  userId: string | null;
  fleetOwnerId: string | null;
  permissions: Permission[];
  tenantName: string | null;
  fullName: string | null;
  email: string | null;
  fleetOwnerName: string | null;
  /** The company's code (drivers type it when they sign in). */
  companyCode?: string | null;
  /** Set for drivers and helpers. */
  employeeCode?: string | null;
  /** Must set up two-step sign-in before using Viking. */
  mfaRequired?: boolean;
  /** Add-on features the company's plan includes. Left out by an older server: treat as all. */
  features?: string[];
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  fleetLimit: number;
  createdAt: string;
}

export interface Branch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  gstin: string | null;
  version: number;
}

export type VehicleStatus =
  | 'AVAILABLE'
  | 'ASSIGNED'
  | 'LOADING'
  | 'IN_TRANSIT'
  | 'UNLOADING'
  | 'UNDER_MAINTENANCE'
  | 'BREAKDOWN'
  | 'INACTIVE';

export interface Vehicle {
  id: string;
  branchId: string;
  ownerId: string | null;
  registrationNo: string;
  vehicleType: string;
  make: string | null;
  model: string | null;
  capacityKg: number | null;
  fuelTankLitres: number | null;
  expectedKmpl: number | null;
  ownership: 'OWNED' | 'LEASED' | 'THIRD_PARTY';
  chassisNo: string | null;
  engineNo: string | null;
  yearOfManufacture: number | null;
  speedLimitKmph?: number | null;
  odometerKm: number;
  status: VehicleStatus;
  version: number;
}

export interface VehicleDocument {
  id: string;
  docType: string;
  docNumber: string | null;
  validFrom: string | null;
  validTo: string;
}

export interface ExpiringDocument {
  documentId: string;
  vehicleId: string;
  registrationNo: string;
  docType: string;
  validTo: string;
}

export interface FleetOwner {
  id: string;
  name: string;
  ownerType: 'INDIVIDUAL' | 'HUF' | 'FIRM' | 'COMPANY';
  pan: string | null;
  gstin: string | null;
  phone: string;
  email: string | null;
  address: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
  vehicleCount?: number;
}

export interface Customer {
  id: string;
  name: string;
  gstin: string | null;
  billingAddress: string | null;
  phone: string | null;
  email: string | null;
  paymentTermsDays: number;
  creditLimit: number | null;
  status: string;
  version: number;
}

export interface Role {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: Permission[];
}

export interface AppUser {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  branchId: string | null;
  status: 'INVITED' | 'ACTIVE' | 'DISABLED';
  roles: string[];
  employeeCode?: string | null;
}

export interface AuditEntry {
  id: number;
  action: string;
  entity: string;
  entityId: string | null;
  actorUserId: string | null;
  after: unknown;
  createdAt: string;
}

export type GeofencePurpose = 'DEPOT' | 'CUSTOMER_SITE' | 'FUEL_STATION' | 'CHECKPOINT' | 'NO_GO' | 'OTHER';

export interface Geofence {
  id: string;
  name: string;
  purpose: GeofencePurpose;
  customerId: string | null;
  lat: number;
  lng: number;
  radiusMetres: number;
  /** Corners as [lng, lat] when the place is drawn as a boundary. */
  shape?: Array<[number, number]> | null;
  alertOnEnter: boolean;
  alertOnExit: boolean;
  active: boolean;
  version: number;
}

export type AlertKind = 'GEOFENCE_ENTER' | 'GEOFENCE_EXIT' | 'OVERSPEED' | 'STOPPAGE' | 'NO_SIGNAL' | 'ROUTE_DEVIATION' | 'SOS' | 'BREAKDOWN' | 'IDLING' | 'DELAYED' | 'UNPLANNED_MOVEMENT' | 'FUEL_DROP' | 'POWER_CUT';
export type AlertSeverity = 'CRITICAL' | 'WARNING' | 'INFO';

/** One visit by a truck to a marked place. */
export interface GeofenceVisit {
  id: string;
  geofenceId: string;
  geofenceName: string;
  purpose: GeofencePurpose;
  vehicleId: string;
  registrationNo: string;
  tripId: string | null;
  tripNo: string | null;
  enteredAt: string;
  leftAt: string | null;
  minutes: number | null;
}

export interface AlertItem {
  id: string;
  kind: AlertKind;
  severity: AlertSeverity;
  vehicleId: string;
  registrationNo: string;
  tripId: string | null;
  tripNo: string | null;
  geofenceName: string | null;
  occurredAt: string;
  lat: number | null;
  lng: number | null;
  title: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'CLOSED';
  acknowledgedAt: string | null;
  note: string | null;
  closedAt?: string | null;
  outcome?: 'RESOLVED' | 'FALSE_ALARM' | 'NO_ACTION_NEEDED' | null;
  closeNote?: string | null;
}

export interface AlertSettings {
  overspeedKmph: number | null;
  stoppageMinutes: number | null;
  noSignalMinutes: number | null;
  idlingMinutes?: number | null;
  delayMinutes?: number | null;
  unplannedMovement?: boolean;
  fuelDropAlert?: boolean;
  powerCutAlert?: boolean;
}
