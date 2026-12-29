import { z } from 'zod';
import { isPermission } from './permissions.js';

/** Indian GSTIN: 2-digit state code, 10-char PAN, entity number, 'Z', checksum. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Indian vehicle registration, e.g. OD02AB1234, MH12DE1433, 22BH1234AA (BH series). */
export const REGISTRATION_PATTERN = /^([A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$/;

const normalisedUpper = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();

export const VEHICLE_STATUSES = [
  'AVAILABLE',
  'ASSIGNED',
  'LOADING',
  'IN_TRANSIT',
  'UNLOADING',
  'UNDER_MAINTENANCE',
  'BREAKDOWN',
  'INACTIVE',
] as const;

export const OWNERSHIP_TYPES = ['OWNED', 'LEASED', 'THIRD_PARTY'] as const;

export const VEHICLE_DOCUMENT_TYPES = [
  'INSURANCE',
  'REGISTRATION_CERTIFICATE',
  'FITNESS',
  'PUC',
  'ROAD_TAX',
  'PERMIT',
] as const;

const slug = z
  .string()
  .min(3)
  .max(40)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lowercase letters, digits and single hyphens');

export const onboardTenantSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug,
  fleetLimit: z.number().int().min(1).max(100_000).default(50),
  admin: z.object({
    email: z.email().transform((e) => e.toLowerCase()),
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().max(20).optional(),
  }),
});

export const branchSchema = z.object({
  code: z.string().trim().min(1).max(20).transform(normalisedUpper),
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(500).optional(),
  gstin: z.string().transform(normalisedUpper).pipe(z.string().regex(GSTIN_PATTERN, 'invalid GSTIN')).optional(),
});

export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export const fleetOwnerSchema = z.object({
  name: z.string().trim().min(2).max(160),
  ownerType: z.enum(['INDIVIDUAL', 'HUF', 'FIRM', 'COMPANY']).default('INDIVIDUAL'),
  pan: z.string().transform(normalisedUpper).pipe(z.string().regex(PAN_PATTERN, 'invalid PAN')).optional(),
  gstin: z.string().transform(normalisedUpper).pipe(z.string().regex(GSTIN_PATTERN, 'invalid GSTIN')).optional(),
  phone: z.string().trim().min(10).max(20),
  email: z.email().transform((e) => e.toLowerCase()).optional(),
  address: z.string().trim().max(500).optional(),
});

export const fleetOwnerUpdateSchema = fleetOwnerSchema.partial().extend({
  // Left out means unchanged, not the new-record default.
  ownerType: z.enum(['INDIVIDUAL', 'HUF', 'FIRM', 'COMPANY']).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  version: z.number().int().positive(),
});

/** A login for a fleet owner's own staff; always gets the FLEET_OWNER role only. */
export const inviteVendorUserSchema = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(20).optional(),
});

const vehicleBase = z.object({
  branchId: z.uuid(),
  /** Fleet owner who supplied the truck; required unless the company owns it. */
  ownerId: z.uuid().optional(),
  registrationNo: z
    .string()
    .transform(normalisedUpper)
    .pipe(z.string().regex(REGISTRATION_PATTERN, 'invalid registration number')),
  vehicleType: z.string().trim().min(2).max(60),
  make: z.string().trim().max(60).optional(),
  model: z.string().trim().max(60).optional(),
  capacityKg: z.number().positive().max(100_000).optional(),
  fuelTankLitres: z.number().positive().max(2_000).optional(),
  expectedKmpl: z.number().positive().max(50).optional(),
  ownership: z.enum(OWNERSHIP_TYPES).default('OWNED'),
  engineNo: z.string().trim().max(40).optional(),
  chassisNo: z.string().trim().max(40).optional(),
  yearOfManufacture: z.number().int().min(1980).max(2100).optional(),
  /** This truck's own speed limit; null or left out uses the company's. */
  speedLimitKmph: z.number().int().min(20).max(150).nullable().optional(),
  odometerKm: z.number().min(0).max(10_000_000).default(0),
});

export const vehicleSchema = vehicleBase.refine((v) => (v.ownership === 'OWNED') === (v.ownerId === undefined), {
  message: 'Company-owned trucks have no fleet owner; leased or third-party trucks need ownerId',
  path: ['ownerId'],
});

// On update the database CHECK constraint enforces ownership/ownerId consistency.
export const vehicleUpdateSchema = vehicleBase
  .omit({ registrationNo: true })
  .partial()
  .extend({
    // The defaults that suit a new truck must not apply to a change: left out means unchanged,
    // not "company-owned" and "odometer 0".
    ownership: z.enum(OWNERSHIP_TYPES).optional(),
    odometerKm: z.number().min(0).max(10_000_000).optional(),
    status: z.enum(VEHICLE_STATUSES).optional(),
    version: z.number().int().positive(),
  });

export const vehicleDocumentSchema = z
  .object({
    docType: z.enum(VEHICLE_DOCUMENT_TYPES),
    docNumber: z.string().trim().max(60).optional(),
    validFrom: z.iso.date().optional(),
    validTo: z.iso.date(),
  })
  .refine((d) => !d.validFrom || d.validFrom <= d.validTo, {
    message: 'validFrom must not be after validTo',
    path: ['validTo'],
  });

export const customerSchema = z.object({
  name: z.string().trim().min(2).max(160),
  gstin: z.string().transform(normalisedUpper).pipe(z.string().regex(GSTIN_PATTERN, 'invalid GSTIN')).optional(),
  billingAddress: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(20).optional(),
  email: z.email().optional(),
  paymentTermsDays: z.number().int().min(0).max(365).default(30),
  creditLimit: z.number().min(0).max(1e12).optional(),
});

export const customerUpdateSchema = customerSchema.partial().extend({
  // Left out means unchanged, not the new-record default of 30 days.
  paymentTermsDays: z.number().int().min(0).max(365).optional(),
  version: z.number().int().positive(),
});

export const roleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .transform((s) => s.toUpperCase().replace(/\s+/g, '_')),
  description: z.string().trim().max(200).optional(),
  permissions: z.array(z.string().refine(isPermission, 'unknown permission')).max(200),
});

export const inviteUserSchema = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(20).optional(),
  branchId: z.uuid().optional(),
  roleIds: z.array(z.uuid()).min(1).max(20),
});

export const setUserRolesSchema = z.object({
  roleIds: z.array(z.uuid()).min(1).max(20),
});

// ------------------------------------------------------------------ trips (Phase 2)
export const TRIP_STATUSES = [
  'BOOKED',
  'ASSIGNED',
  'TRUCK_ARRIVED',
  'LOADING',
  'LOADED',
  'IN_TRANSIT',
  'ARRIVED',
  'UNLOADING',
  'UNLOADED',
  'POD_VERIFIED',
  'INVOICED',
  'PAID',
  'CLOSED',
  'CANCELLED',
] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

/**
 * The trip lifecycle from the spec, as allowed moves. INVOICED and PAID are reached by
 * the finance module, not by hand; CANCELLED only before goods are loaded.
 */
export const TRIP_TRANSITIONS: Record<TripStatus, readonly TripStatus[]> = {
  BOOKED: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['TRUCK_ARRIVED', 'CANCELLED'],
  TRUCK_ARRIVED: ['LOADING', 'CANCELLED'],
  LOADING: ['LOADED'],
  LOADED: ['IN_TRANSIT'],
  IN_TRANSIT: ['ARRIVED'],
  ARRIVED: ['UNLOADING'],
  UNLOADING: ['UNLOADED'],
  UNLOADED: ['POD_VERIFIED'],
  POD_VERIFIED: ['CLOSED'],
  INVOICED: ['PAID', 'CLOSED'],
  PAID: ['CLOSED'],
  CLOSED: [],
  CANCELLED: [],
};

/** Stages the crew (drivers, helpers) may move a trip into; the rest need trip:write. */
export const CREW_STAGES: readonly TripStatus[] = [
  'TRUCK_ARRIVED',
  'LOADING',
  'LOADED',
  'IN_TRANSIT',
  'ARRIVED',
  'UNLOADING',
  'UNLOADED',
];

/** Vehicle status that follows each trip stage, so the fleet board stays truthful. */
export const VEHICLE_STATUS_FOR_TRIP: Partial<Record<TripStatus, (typeof VEHICLE_STATUSES)[number]>> = {
  ASSIGNED: 'ASSIGNED',
  TRUCK_ARRIVED: 'ASSIGNED',
  LOADING: 'LOADING',
  LOADED: 'LOADING',
  IN_TRANSIT: 'IN_TRANSIT',
  ARRIVED: 'IN_TRANSIT',
  UNLOADING: 'UNLOADING',
  UNLOADED: 'AVAILABLE',
  CANCELLED: 'AVAILABLE',
};

/** Documents without which a truck must not be sent out. */
export const BLOCKING_DOCUMENTS = ['INSURANCE', 'FITNESS', 'PUC', 'PERMIT'] as const;

const stopSchema = z.object({
  kind: z.enum(['PICKUP', 'DELIVERY', 'WAYPOINT']),
  name: z.string().trim().min(2).max(160),
  address: z.string().trim().max(500).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  plannedAt: z.iso.datetime({ offset: true }).optional(),
});

export const tripSchema = z
  .object({
    tripType: z.enum(['DELIVERY', 'RETURN', 'EMPTY_MOVEMENT']).default('DELIVERY'),
    customerId: z.uuid().optional(),
    goodsSummary: z.string().trim().max(500).optional(),
    freightAmount: z.number().min(0).max(1e10).optional(),
    plannedStart: z.iso.datetime({ offset: true }).optional(),
    plannedEnd: z.iso.datetime({ offset: true }).optional(),
    notes: z.string().trim().max(2000).optional(),
    stops: z.array(stopSchema).min(2).max(30),
  })
  .refine((t) => t.tripType === 'EMPTY_MOVEMENT' || t.customerId, {
    message: 'Choose the customer for this trip',
    path: ['customerId'],
  })
  .refine((t) => t.stops.some((s) => s.kind === 'PICKUP') && t.stops.some((s) => s.kind === 'DELIVERY'), {
    message: 'A trip needs at least one pickup and one delivery stop',
    path: ['stops'],
  })
  .refine((t) => !t.plannedStart || !t.plannedEnd || t.plannedStart <= t.plannedEnd, {
    message: 'The planned end must be after the planned start',
    path: ['plannedEnd'],
  });

export const assignTripSchema = z.object({
  vehicleId: z.uuid(),
  driverUserId: z.uuid(),
  helperUserId: z.uuid().optional(),
  version: z.number().int().positive(),
});

export const tripStatusSchema = z.object({
  status: z.enum(TRIP_STATUSES),
  version: z.number().int().positive(),
  note: z.string().trim().max(500).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  /** When the stage really happened, for moves recorded on a phone without signal and sent later. */
  happenedAt: z.iso.datetime({ offset: true }).optional(),
});

export type TripInput = z.infer<typeof tripSchema>;
export type FleetOwnerInput = z.infer<typeof fleetOwnerSchema>;
export type OnboardTenantInput = z.infer<typeof onboardTenantSchema>;
export type BranchInput = z.infer<typeof branchSchema>;
export type VehicleInput = z.infer<typeof vehicleSchema>;
export type VehicleUpdateInput = z.infer<typeof vehicleUpdateSchema>;
export type VehicleDocumentInput = z.infer<typeof vehicleDocumentSchema>;
export type CustomerInput = z.infer<typeof customerSchema>;
export type CustomerUpdateInput = z.infer<typeof customerUpdateSchema>;
export type RoleInput = z.infer<typeof roleSchema>;
export type InviteUserInput = z.infer<typeof inviteUserSchema>;
