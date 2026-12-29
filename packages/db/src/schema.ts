/**
 * Drizzle table definitions used for typed queries. The DDL itself (including row-level
 * security, grants and checks) lives in ../migrations/*.sql and is the source of truth.
 */
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const tenant = pgTable('tenant', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  status: text('status').notNull().default('ACTIVE'),
  fleetLimit: integer('fleet_limit').notNull().default(50),
  /** The plan the company is on; the fleet limit is copied from it when the plan is assigned. */
  planId: uuid('plan_id'),
  /** Add-on features the company may use, copied from its plan. Null means all of them. */
  features: text('features').array(),
  /** Days of location history the company may look back over; null = the platform's 90. */
  historyDays: integer('history_days'),
  /** Most marked places the company may keep active; null = no limit. */
  geofenceLimit: integer('geofence_limit'),
  /** The discount Xolnet has given the company on its subscription, and since when. */
  discountId: uuid('discount_id'),
  discountSince: ts('discount_since'),
  /** MONTHLY or YEARLY: how the company pays for its plan. */
  billing: text('billing').notNull().default('MONTHLY'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const permission = pgTable('permission', {
  code: text('code').primaryKey(),
  description: text('description').notNull(),
});

export const branch = pgTable('branch', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  address: text('address'),
  gstin: text('gstin'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const fleetOwner = pgTable('fleet_owner', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  ownerType: text('owner_type').notNull().default('INDIVIDUAL'),
  pan: text('pan'),
  gstin: text('gstin'),
  phone: text('phone').notNull(),
  email: text('email'),
  address: text('address'),
  status: text('status').notNull().default('ACTIVE'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const appUser = pgTable('app_user', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  cognitoSub: text('cognito_sub'),
  email: text('email').notNull(),
  fullName: text('full_name').notNull(),
  phone: text('phone'),
  branchId: uuid('branch_id'),
  fleetOwnerId: uuid('fleet_owner_id'),
  /** Set for drivers and helpers, who sign in on the driver app with this and a PIN. */
  employeeCode: text('employee_code'),
  status: text('status').notNull().default('INVITED'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const role = pgTable('role', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const rolePermission = pgTable(
  'role_permission',
  {
    tenantId: uuid('tenant_id').notNull(),
    roleId: uuid('role_id').notNull(),
    permissionCode: text('permission_code').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.roleId, t.permissionCode] })],
);

export const userRole = pgTable(
  'user_role',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    roleId: uuid('role_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId, t.roleId] })],
);

export const vehicle = pgTable('vehicle', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  ownerId: uuid('owner_id'),
  registrationNo: text('registration_no').notNull(),
  vehicleType: text('vehicle_type').notNull(),
  make: text('make'),
  model: text('model'),
  capacityKg: numeric('capacity_kg', { mode: 'number' }),
  fuelTankLitres: numeric('fuel_tank_litres', { mode: 'number' }),
  expectedKmpl: numeric('expected_kmpl', { mode: 'number' }),
  ownership: text('ownership').notNull().default('OWNED'),
  engineNo: text('engine_no'),
  chassisNo: text('chassis_no'),
  yearOfManufacture: integer('year_of_manufacture'),
  speedLimitKmph: integer('speed_limit_kmph'),
  odometerKm: numeric('odometer_km', { mode: 'number' }).notNull().default(0),
  status: text('status').notNull().default('AVAILABLE'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const vehicleDocument = pgTable('vehicle_document', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  vehicleId: uuid('vehicle_id').notNull(),
  docType: text('doc_type').notNull(),
  docNumber: text('doc_number'),
  validFrom: date('valid_from'),
  validTo: date('valid_to').notNull(),
  s3Key: text('s3_key'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const customer = pgTable('customer', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  gstin: text('gstin'),
  billingAddress: text('billing_address'),
  phone: text('phone'),
  email: text('email'),
  paymentTermsDays: integer('payment_terms_days').notNull().default(30),
  creditLimit: numeric('credit_limit', { mode: 'number' }),
  status: text('status').notNull().default('ACTIVE'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const auditLog = pgTable('audit_log', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id').notNull(),
  actorUserId: uuid('actor_user_id'),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id'),
  before: jsonb('before'),
  after: jsonb('after'),
  createdAt: ts('created_at').notNull().defaultNow(),
  prevHash: text('prev_hash'),
  hash: text('hash').notNull(),
});

export const outboxEvent = pgTable('outbox_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  type: text('type').notNull(),
  payload: jsonb('payload').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  relayedAt: ts('relayed_at'),
});

// ---------------------------------------------------------------- Phase 2: trips
export const tripCounter = pgTable(
  'trip_counter',
  {
    tenantId: uuid('tenant_id').notNull(),
    period: text('period').notNull(),
    lastValue: integer('last_value').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.period] })],
);

export const trip = pgTable('trip', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tripNo: text('trip_no').notNull(),
  customerId: uuid('customer_id'),
  vehicleId: uuid('vehicle_id'),
  ownerId: uuid('owner_id'),
  status: text('status').notNull().default('BOOKED'),
  tripType: text('trip_type').notNull().default('DELIVERY'),
  goodsSummary: text('goods_summary'),
  freightAmount: numeric('freight_amount', { mode: 'number' }),
  rateLaneId: uuid('rate_lane_id'),
  plannedRouteId: uuid('planned_route_id'),
  freightSource: text('freight_source').notNull().default('MANUAL'),
  freightDetail: jsonb('freight_detail'),
  plannedStart: ts('planned_start'),
  plannedEnd: ts('planned_end'),
  actualStart: ts('actual_start'),
  actualEnd: ts('actual_end'),
  notes: text('notes'),
  detentionWaivedAt: ts('detention_waived_at'),
  detentionWaivedBy: uuid('detention_waived_by'),
  detentionWaiveReason: text('detention_waive_reason'),
  /** Set when the trip was booked from a regular booking, with the day it was booked for. */
  bookingTemplateId: uuid('booking_template_id'),
  bookedFor: date('booked_for', { mode: 'string' }),
  /** Distance and driving time by GPS, worked out when the goods are unloaded. */
  gpsKm: numeric('gps_km', { mode: 'number' }),
  gpsDrivingMinutes: integer('gps_driving_minutes'),
  gpsComputedAt: ts('gps_computed_at'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const tripStop = pgTable('trip_stop', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tripId: uuid('trip_id').notNull(),
  seq: integer('seq').notNull(),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  address: text('address'),
  lat: numeric('lat', { mode: 'number' }),
  lng: numeric('lng', { mode: 'number' }),
  plannedAt: ts('planned_at'),
  arrivedAt: ts('arrived_at'),
  departedAt: ts('departed_at'),
});

export const tripCrew = pgTable(
  'trip_crew',
  {
    tenantId: uuid('tenant_id').notNull(),
    tripId: uuid('trip_id').notNull(),
    userId: uuid('user_id').notNull(),
    crewRole: text('crew_role').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.tripId, t.userId] })],
);

export const tripStatusHistory = pgTable('trip_status_history', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id').notNull(),
  tripId: uuid('trip_id').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status').notNull(),
  actorUserId: uuid('actor_user_id'),
  note: text('note'),
  lat: numeric('lat', { mode: 'number' }),
  lng: numeric('lng', { mode: 'number' }),
  createdAt: ts('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------- Phase 2: GPS devices
export const gpsDevice = pgTable('gps_device', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  /** Null while the tracker is in stock, not yet fitted to a truck. */
  vehicleId: uuid('vehicle_id'),
  deviceId: text('device_id').notNull(),
  protocol: text('protocol').notNull(),
  label: text('label'),
  /** Null while in stock: the token is made when the tracker is fitted. */
  tokenHash: text('token_hash'),
  status: text('status').notNull().default('ACTIVE'),
  manufacturer: text('manufacturer'),
  model: text('model'),
  serialNo: text('serial_no'),
  firmware: text('firmware'),
  simProvider: text('sim_provider'),
  simIccid: text('sim_iccid'),
  installedOn: date('installed_on', { mode: 'string' }),
  reportingSeconds: integer('reporting_seconds'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  retiredAt: ts('retired_at'),
});

/** Who agreed that a truck's position may be shared, and when it was withdrawn. */
export const vehicleDataConsent = pgTable('vehicle_data_consent', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  vehicleId: uuid('vehicle_id').notNull(),
  fleetOwnerId: uuid('fleet_owner_id'),
  givenBy: uuid('given_by').notNull(),
  givenByFleetOwner: boolean('given_by_fleet_owner').notNull().default(false),
  basis: text('basis').notNull(),
  givenAt: ts('given_at').notNull().defaultNow(),
  withdrawnAt: ts('withdrawn_at'),
  withdrawnBy: uuid('withdrawn_by'),
  withdrawnReason: text('withdrawn_reason'),
});

export const gpsIntegration = pgTable('gps_integration', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  fleetOwnerId: uuid('fleet_owner_id'),
  name: text('name').notNull(),
  provider: text('provider').notNull(),
  kind: text('kind').notNull(),
  mapping: jsonb('mapping').notNull(),
  pullConfig: jsonb('pull_config'),
  secretSealed: text('secret_sealed'),
  tokenHash: text('token_hash'),
  status: text('status').notNull().default('ACTIVE'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

// ---------------------------------------------------------------- Phase 3: cargo and proof of delivery
export const tripItem = pgTable('trip_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tripId: uuid('trip_id').notNull(),
  pickupStopId: uuid('pickup_stop_id'),
  stopId: uuid('stop_id'),
  description: text('description').notNull(),
  sku: text('sku'),
  hsnCode: text('hsn_code'),
  uom: text('uom').notNull().default('NOS'),
  quantity: numeric('quantity', { mode: 'number' }).notNull(),
  packages: integer('packages'),
  weightKg: numeric('weight_kg', { mode: 'number' }),
  declaredValue: numeric('declared_value', { mode: 'number' }),
  fragile: boolean('fragile').notNull().default(false),
  hazardous: boolean('hazardous').notNull().default(false),
  handlingNotes: text('handling_notes'),
  ownership: text('ownership').notNull().default('CUSTOMER_CUSTODY'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const cargoEvent = pgTable('cargo_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tripId: uuid('trip_id').notNull(),
  stopId: uuid('stop_id'),
  kind: text('kind').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  recordedBy: uuid('recorded_by'),
  recordedAt: ts('recorded_at').notNull().defaultNow(),
  lat: numeric('lat', { mode: 'number' }),
  lng: numeric('lng', { mode: 'number' }),
  driverAcknowledgedBy: uuid('driver_acknowledged_by'),
  recipientName: text('recipient_name'),
  recipientPhone: text('recipient_phone'),
  remarks: text('remarks'),
});

export const cargoEventLine = pgTable(
  'cargo_event_line',
  {
    tenantId: uuid('tenant_id').notNull(),
    eventId: uuid('event_id').notNull(),
    tripItemId: uuid('trip_item_id').notNull(),
    qtyGood: numeric('qty_good', { mode: 'number' }).notNull().default(0),
    qtyDamaged: numeric('qty_damaged', { mode: 'number' }).notNull().default(0),
    qtyRejected: numeric('qty_rejected', { mode: 'number' }).notNull().default(0),
    conditionNote: text('condition_note'),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.eventId, t.tripItemId] })],
);

export const evidenceFile = pgTable('evidence_file', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tripId: uuid('trip_id').notNull(),
  kind: text('kind').notNull(),
  s3Key: text('s3_key').notNull(),
  sha256: text('sha256'),
  contentType: text('content_type').notNull(),
  sizeBytes: integer('size_bytes'),
  capturedAt: ts('captured_at'),
  lat: numeric('lat', { mode: 'number' }),
  lng: numeric('lng', { mode: 'number' }),
  uploadedBy: uuid('uploaded_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const cargoEventEvidence = pgTable(
  'cargo_event_evidence',
  {
    tenantId: uuid('tenant_id').notNull(),
    eventId: uuid('event_id').notNull(),
    evidenceId: uuid('evidence_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.eventId, t.evidenceId] })],
);

export const discrepancyCase = pgTable('discrepancy_case', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tripId: uuid('trip_id').notNull(),
  tripItemId: uuid('trip_item_id').notNull(),
  eventId: uuid('event_id').notNull(),
  kind: text('kind').notNull(),
  quantity: numeric('quantity', { mode: 'number' }).notNull(),
  valueEstimate: numeric('value_estimate', { mode: 'number' }),
  status: text('status').notNull().default('OPEN'),
  ownerUserId: uuid('owner_user_id'),
  resolution: text('resolution'),
  createdAt: ts('created_at').notNull().defaultNow(),
  resolvedAt: ts('resolved_at'),
  resolvedBy: uuid('resolved_by'),
  version: integer('version').notNull().default(1),
});

export const discrepancyNote = pgTable('discrepancy_note', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id').notNull(),
  caseId: uuid('case_id').notNull(),
  authorId: uuid('author_id'),
  note: text('note').notNull(),
  statusTo: text('status_to'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const proofOfDelivery = pgTable('proof_of_delivery', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tripId: uuid('trip_id').notNull(),
  unloadingEventId: uuid('unloading_event_id').notNull(),
  status: text('status').notNull().default('PENDING'),
  verifiedBy: uuid('verified_by'),
  verifiedAt: ts('verified_at'),
  note: text('note'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------- Phase 4: fuel and expenses
export const fuelEntry = pgTable('fuel_entry', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  vehicleId: uuid('vehicle_id').notNull(),
  tripId: uuid('trip_id'),
  ownerId: uuid('owner_id'),
  driverUserId: uuid('driver_user_id'),
  idempotencyKey: text('idempotency_key').notNull(),
  source: text('source').notNull().default('MANUAL'),
  fuelType: text('fuel_type').notNull().default('DIESEL'),
  litres: numeric('litres', { mode: 'number' }).notNull(),
  pricePerLitre: numeric('price_per_litre', { mode: 'number' }).notNull(),
  amount: numeric('amount', { mode: 'number' }).notNull(),
  odometerKm: numeric('odometer_km', { mode: 'number' }),
  fullTank: boolean('full_tank').notNull().default(true),
  stationName: text('station_name'),
  receiptNo: text('receipt_no'),
  fuelCardLast4: text('fuel_card_last4'),
  filledAt: ts('filled_at').notNull(),
  lat: numeric('lat', { mode: 'number' }),
  lng: numeric('lng', { mode: 'number' }),
  receiptEvidenceId: uuid('receipt_evidence_id'),
  anomalies: jsonb('anomalies').notNull().default([]),
  status: text('status').notNull().default('PENDING'),
  recordedBy: uuid('recorded_by'),
  decidedBy: uuid('decided_by'),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  createdAt: ts('created_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const expense = pgTable('expense', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tripId: uuid('trip_id'),
  vehicleId: uuid('vehicle_id'),
  ownerId: uuid('owner_id'),
  idempotencyKey: text('idempotency_key').notNull(),
  category: text('category').notNull(),
  amount: numeric('amount', { mode: 'number' }).notNull(),
  description: text('description'),
  incurredAt: ts('incurred_at').notNull(),
  paidBy: text('paid_by').notNull().default('DRIVER_CASH'),
  recoverable: boolean('recoverable').notNull().default(false),
  receiptEvidenceId: uuid('receipt_evidence_id'),
  status: text('status').notNull().default('PENDING'),
  recordedBy: uuid('recorded_by'),
  decidedBy: uuid('decided_by'),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  createdAt: ts('created_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

// ---------------------------------------------------------------- Phase 4: invoicing
export const billingSettings = pgTable('billing_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  legalName: text('legal_name').notNull(),
  gstRegime: text('gst_regime').notNull(),
  gstRate: numeric('gst_rate', { mode: 'number' }).notNull(),
  sacCode: text('sac_code').notNull(),
  invoicePrefix: text('invoice_prefix').notNull(),
  pan: text('pan'),
  bankName: text('bank_name'),
  bankAccountNo: text('bank_account_no'),
  bankIfsc: text('bank_ifsc'),
  terms: text('terms'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const invoiceSeries = pgTable('invoice_series', {
  tenantId: uuid('tenant_id').notNull(),
  prefix: text('prefix').notNull(),
  fy: text('fy').notNull(),
  lastNo: integer('last_no').notNull().default(0),
});

export const invoice = pgTable('invoice', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  invoiceNo: text('invoice_no'),
  status: text('status').notNull().default('DRAFT'),
  customerId: uuid('customer_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  invoiceDate: date('invoice_date', { mode: 'string' }).notNull(),
  dueDate: date('due_date', { mode: 'string' }).notNull(),
  includeCharges: boolean('include_charges').notNull().default(true),
  gstRegime: text('gst_regime').notNull(),
  gstRate: numeric('gst_rate', { mode: 'number' }).notNull(),
  reverseCharge: boolean('reverse_charge').notNull(),
  interState: boolean('inter_state').notNull(),
  supplierState: text('supplier_state'),
  placeOfSupply: text('place_of_supply'),
  taxableValue: numeric('taxable_value', { mode: 'number' }).notNull().default(0),
  cgst: numeric('cgst', { mode: 'number' }).notNull().default(0),
  sgst: numeric('sgst', { mode: 'number' }).notNull().default(0),
  igst: numeric('igst', { mode: 'number' }).notNull().default(0),
  taxOnReverseCharge: numeric('tax_on_reverse_charge', { mode: 'number' }).notNull().default(0),
  roundOff: numeric('round_off', { mode: 'number' }).notNull().default(0),
  total: numeric('total', { mode: 'number' }).notNull().default(0),
  amountInWords: text('amount_in_words'),
  supplier: jsonb('supplier'),
  buyer: jsonb('buyer'),
  notes: text('notes'),
  cancelReason: text('cancel_reason'),
  createdBy: uuid('created_by'),
  issuedBy: uuid('issued_by'),
  issuedAt: ts('issued_at'),
  cancelledBy: uuid('cancelled_by'),
  cancelledAt: ts('cancelled_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const invoiceLine = pgTable('invoice_line', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  seq: integer('seq').notNull(),
  tripId: uuid('trip_id'),
  expenseId: uuid('expense_id'),
  kind: text('kind').notNull(),
  description: text('description').notNull(),
  sacCode: text('sac_code').notNull(),
  taxableValue: numeric('taxable_value', { mode: 'number' }).notNull(),
  gstRate: numeric('gst_rate', { mode: 'number' }).notNull(),
  cgst: numeric('cgst', { mode: 'number' }).notNull().default(0),
  sgst: numeric('sgst', { mode: 'number' }).notNull().default(0),
  igst: numeric('igst', { mode: 'number' }).notNull().default(0),
});

export const invoiceTrip = pgTable('invoice_trip', {
  tenantId: uuid('tenant_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  tripId: uuid('trip_id').notNull(),
  active: boolean('active').notNull().default(true),
});

// ---------------------------------------------------------------- Phase 4: payments
export const payment = pgTable('payment', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  receiptNo: text('receipt_no').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  customerId: uuid('customer_id').notNull(),
  receivedOn: date('received_on', { mode: 'string' }).notNull(),
  mode: text('mode').notNull(),
  reference: text('reference'),
  amount: numeric('amount', { mode: 'number' }).notNull(),
  tdsAmount: numeric('tds_amount', { mode: 'number' }).notNull().default(0),
  status: text('status').notNull().default('RECEIVED'),
  notes: text('notes'),
  reverseReason: text('reverse_reason'),
  reversedBy: uuid('reversed_by'),
  reversedAt: ts('reversed_at'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const paymentAllocation = pgTable('payment_allocation', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  paymentId: uuid('payment_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  amount: numeric('amount', { mode: 'number' }).notNull(),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const creditNote = pgTable('credit_note', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  creditNoteNo: text('credit_note_no').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  customerId: uuid('customer_id').notNull(),
  noteDate: date('note_date', { mode: 'string' }).notNull(),
  reason: text('reason').notNull(),
  taxableValue: numeric('taxable_value', { mode: 'number' }).notNull(),
  gstRate: numeric('gst_rate', { mode: 'number' }).notNull(),
  cgst: numeric('cgst', { mode: 'number' }).notNull().default(0),
  sgst: numeric('sgst', { mode: 'number' }).notNull().default(0),
  igst: numeric('igst', { mode: 'number' }).notNull().default(0),
  taxOnReverseCharge: numeric('tax_on_reverse_charge', { mode: 'number' }).notNull().default(0),
  roundOff: numeric('round_off', { mode: 'number' }).notNull().default(0),
  total: numeric('total', { mode: 'number' }).notNull(),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------- Phase 4: lease settlements
export const leaseTerms = pgTable('lease_terms', {
  tenantId: uuid('tenant_id').notNull(),
  ownerId: uuid('owner_id').notNull(),
  basis: text('basis').notNull(),
  sharePct: numeric('share_pct', { mode: 'number' }),
  perTripAmount: numeric('per_trip_amount', { mode: 'number' }),
  monthlyRent: numeric('monthly_rent', { mode: 'number' }),
  deductFuel: boolean('deduct_fuel').notNull().default(true),
  deductCategories: text('deduct_categories').array().notNull().default([]),
  tdsDeclaration: boolean('tds_declaration').notNull().default(false),
  effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
  notes: text('notes'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const fleetOwnerAdvance = pgTable('fleet_owner_advance', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  ownerId: uuid('owner_id').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  kind: text('kind').notNull().default('ADVANCE'),
  paidOn: date('paid_on', { mode: 'string' }).notNull(),
  amount: numeric('amount', { mode: 'number' }).notNull(),
  mode: text('mode'),
  reference: text('reference'),
  notes: text('notes'),
  fromSettlement: uuid('from_settlement'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const settlement = pgTable('settlement', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  ownerId: uuid('owner_id').notNull(),
  settlementNo: text('settlement_no'),
  status: text('status').notNull().default('DRAFT'),
  periodFrom: date('period_from', { mode: 'string' }).notNull(),
  periodTo: date('period_to', { mode: 'string' }).notNull(),
  basis: text('basis').notNull(),
  terms: jsonb('terms').notNull(),
  gross: numeric('gross', { mode: 'number' }).notNull().default(0),
  fuel: numeric('fuel', { mode: 'number' }).notNull().default(0),
  expenses: numeric('expenses', { mode: 'number' }).notNull().default(0),
  advances: numeric('advances', { mode: 'number' }).notNull().default(0),
  tdsRate: numeric('tds_rate', { mode: 'number' }).notNull().default(0),
  tds: numeric('tds', { mode: 'number' }).notNull().default(0),
  net: numeric('net', { mode: 'number' }).notNull().default(0),
  skippedTrips: text('skipped_trips').array().notNull().default([]),
  preparedBy: uuid('prepared_by'),
  approvedBy: uuid('approved_by'),
  approvedAt: ts('approved_at'),
  paidOn: date('paid_on', { mode: 'string' }),
  payMode: text('pay_mode'),
  payReference: text('pay_reference'),
  paidBy: uuid('paid_by'),
  cancelReason: text('cancel_reason'),
  cancelledBy: uuid('cancelled_by'),
  cancelledAt: ts('cancelled_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const settlementLine = pgTable('settlement_line', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  settlementId: uuid('settlement_id').notNull(),
  ownerId: uuid('owner_id').notNull(),
  seq: integer('seq').notNull(),
  kind: text('kind').notNull(),
  tripId: uuid('trip_id'),
  vehicleId: uuid('vehicle_id'),
  fuelEntryId: uuid('fuel_entry_id'),
  expenseId: uuid('expense_id'),
  advanceId: uuid('advance_id'),
  description: text('description').notNull(),
  amount: numeric('amount', { mode: 'number' }).notNull(),
  active: boolean('active').notNull().default(true),
});

// ---------------------------------------------------------------- Phase 4: rate cards
export const rateCard = pgTable('rate_card', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  customerId: uuid('customer_id'),
  name: text('name').notNull(),
  validFrom: date('valid_from', { mode: 'string' }).notNull(),
  validTo: date('valid_to', { mode: 'string' }),
  status: text('status').notNull().default('ACTIVE'),
  notes: text('notes'),
  detentionFreeHours: integer('detention_free_hours'),
  detentionPerDay: numeric('detention_per_day', { mode: 'number' }),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const rateLane = pgTable('rate_lane', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  rateCardId: uuid('rate_card_id').notNull(),
  origin: text('origin').notNull(),
  destination: text('destination').notNull(),
  originKey: text('origin_key').notNull(),
  destinationKey: text('destination_key').notNull(),
  vehicleType: text('vehicle_type'),
  basis: text('basis').notNull(),
  rate: numeric('rate', { mode: 'number' }).notNull(),
  minCharge: numeric('min_charge', { mode: 'number' }),
  distanceKm: numeric('distance_km', { mode: 'number' }),
  extraStopCharge: numeric('extra_stop_charge', { mode: 'number' }),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------- Phase 4: Tally
export const tallySettings = pgTable('tally_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  settings: jsonb('settings').notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const tallyExport = pgTable('tally_export', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  periodFrom: date('period_from', { mode: 'string' }).notNull(),
  periodTo: date('period_to', { mode: 'string' }).notNull(),
  kinds: text('kinds').array().notNull(),
  counts: jsonb('counts').notNull(),
  mastersXml: text('masters_xml').notNull(),
  vouchersXml: text('vouchers_xml').notNull(),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const tallyExportItem = pgTable('tally_export_item', {
  tenantId: uuid('tenant_id').notNull(),
  exportId: uuid('export_id').notNull(),
  kind: text('kind').notNull(),
  sourceId: uuid('source_id').notNull(),
  number: text('number').notNull(),
});

// ---------------------------------------------------------------- Phase 5: savings and ROI
export const savingsBaseline = pgTable('savings_baseline', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  versionNo: integer('version_no').notNull(),
  effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
  metrics: jsonb('metrics').notNull(),
  status: text('status').notNull().default('DRAFT'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  approvedBy: uuid('approved_by'),
  approvedAt: ts('approved_at'),
  version: integer('version').notNull().default(1),
});

export const savingsEntry = pgTable('savings_entry', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  category: text('category').notNull(),
  sourceKind: text('source_kind').notNull(),
  sourceId: uuid('source_id').notNull(),
  sourcePeriod: text('source_period').notNull().default(''),
  baselineId: uuid('baseline_id'),
  amount: numeric('amount', { mode: 'number' }).notNull(),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  basis: text('basis').notNull(),
  status: text('status').notNull().default('ESTIMATED'),
  recordedBy: uuid('recorded_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  validatedBy: uuid('validated_by'),
  validatedAt: ts('validated_at'),
  verifiedBy: uuid('verified_by'),
  verifiedAt: ts('verified_at'),
  rejectedBy: uuid('rejected_by'),
  rejectedAt: ts('rejected_at'),
  note: text('note'),
  version: integer('version').notNull().default(1),
});

export const roiScenario = pgTable('roi_scenario', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  inputs: jsonb('inputs').notNull(),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

// ------------------------------------------------------------------ geofences and alerts (0016)
export const geofence = pgTable('geofence', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  purpose: text('purpose').notNull(),
  customerId: uuid('customer_id'),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  radiusMetres: integer('radius_metres').notNull(),
  /** Corners as [lng, lat] when the place is drawn as a boundary; null for a circle. */
  shape: jsonb('shape').$type<Array<[number, number]> | null>(),
  alertOnEnter: boolean('alert_on_enter').notNull().default(false),
  alertOnExit: boolean('alert_on_exit').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const alertSettings = pgTable('alert_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  overspeedKmph: integer('overspeed_kmph'),
  stoppageMinutes: integer('stoppage_minutes'),
  noSignalMinutes: integer('no_signal_minutes'),
  idlingMinutes: integer('idling_minutes').default(15),
  delayMinutes: integer('delay_minutes').default(60),
  unplannedMovement: boolean('unplanned_movement').notNull().default(false),
  fuelDropAlert: boolean('fuel_drop_alert').notNull().default(true),
  powerCutAlert: boolean('power_cut_alert').notNull().default(true),
  deviceStaleMinutes: integer('device_stale_minutes').notNull().default(15),
  deviceOfflineMinutes: integer('device_offline_minutes').notNull().default(60),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const alert = pgTable('alert', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  kind: text('kind').notNull(),
  vehicleId: uuid('vehicle_id').notNull(),
  tripId: uuid('trip_id'),
  geofenceId: uuid('geofence_id'),
  occurredAt: ts('occurred_at').notNull(),
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  details: jsonb('details').notNull().default({}),
  dedupKey: text('dedup_key').notNull(),
  status: text('status').notNull().default('OPEN'),
  acknowledgedBy: uuid('acknowledged_by'),
  acknowledgedAt: ts('acknowledged_at'),
  note: text('note'),
  closedBy: uuid('closed_by'),
  closedAt: ts('closed_at'),
  outcome: text('outcome'),
  closeNote: text('close_note'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

/** Every visit to a marked place, with how long the truck stayed. */
export const geofenceVisit = pgTable('geofence_visit', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  vehicleId: uuid('vehicle_id').notNull(),
  geofenceId: uuid('geofence_id').notNull(),
  tripId: uuid('trip_id'),
  enteredAt: ts('entered_at').notNull(),
  leftAt: ts('left_at'),
  minutes: integer('minutes'),
});

export const vehicleAlertState = pgTable('vehicle_alert_state', {
  tenantId: uuid('tenant_id').notNull(),
  vehicleId: uuid('vehicle_id').notNull(),
  memory: jsonb('memory').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const maintenanceSchedule = pgTable('maintenance_schedule', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  vehicleId: uuid('vehicle_id').notNull(),
  kind: text('kind').notNull(),
  everyKm: integer('every_km'),
  everyDays: integer('every_days'),
  lastDoneOn: date('last_done_on', { mode: 'string' }),
  lastDoneKm: numeric('last_done_km', { mode: 'number' }),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const maintenanceJob = pgTable('maintenance_job', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  vehicleId: uuid('vehicle_id').notNull(),
  kind: text('kind').notNull(),
  description: text('description').notNull(),
  workshop: text('workshop'),
  offRoad: boolean('off_road').notNull().default(true),
  openedOn: date('opened_on', { mode: 'string' }).notNull(),
  openedBy: uuid('opened_by'),
  odometerKm: numeric('odometer_km', { mode: 'number' }),
  status: text('status').notNull().default('OPEN'),
  closedOn: date('closed_on', { mode: 'string' }),
  closedBy: uuid('closed_by'),
  partsCost: numeric('parts_cost', { mode: 'number' }).notNull().default(0),
  labourCost: numeric('labour_cost', { mode: 'number' }).notNull().default(0),
  billNo: text('bill_no'),
  note: text('note'),
  cancelReason: text('cancel_reason'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const trackingLink = pgTable('tracking_link', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tripId: uuid('trip_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  revokedBy: uuid('revoked_by'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  viewCount: integer('view_count').notNull().default(0),
  lastViewedAt: ts('last_viewed_at'),
});

export const plannedRoute = pgTable('planned_route', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  fromName: text('from_name').notNull(),
  fromLat: doublePrecision('from_lat').notNull(),
  fromLng: doublePrecision('from_lng').notNull(),
  toName: text('to_name').notNull(),
  toLat: doublePrecision('to_lat').notNull(),
  toLng: doublePrecision('to_lng').notNull(),
  via: jsonb('via').$type<Array<{ name: string; position: [number, number] }>>().notNull().default([]),
  line: jsonb('line').$type<Array<[number, number]>>().notNull(),
  distanceKm: numeric('distance_km', { mode: 'number' }).notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  roadLabel: text('road_label'),
  corridorMetres: integer('corridor_metres').notNull().default(1000),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const geoUsage = pgTable('geo_usage', {
  tenantId: uuid('tenant_id').notNull(),
  day: date('day').notNull(),
  kind: text('kind').notNull(),
  count: integer('count').notNull().default(0),
});

/** The assistant's daily counts per person. The questions themselves are never stored. */
export const assistantUsage = pgTable('assistant_usage', {
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  day: date('day').notNull(),
  questions: integer('questions').notNull().default(0),
  inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
  outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
  helpful: integer('helpful').notNull().default(0),
  unhelpful: integer('unhelpful').notNull().default(0),
});

export const tyre = pgTable('tyre', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  serialNo: text('serial_no').notNull(),
  brand: text('brand').notNull(),
  model: text('model'),
  size: text('size').notNull(),
  retreadCount: integer('retread_count').notNull().default(0),
  purchasedOn: date('purchased_on', { mode: 'string' }).notNull(),
  supplier: text('supplier'),
  purchaseCost: numeric('purchase_cost', { mode: 'number' }).notNull(),
  totalCost: numeric('total_cost', { mode: 'number' }).notNull(),
  expectedLifeKm: integer('expected_life_km').notNull(),
  status: text('status').notNull().default('IN_STOCK'),
  vehicleId: uuid('vehicle_id'),
  position: text('position'),
  fittedOn: date('fitted_on', { mode: 'string' }),
  fittedKm: numeric('fitted_km', { mode: 'number' }),
  lifeKm: numeric('life_km', { mode: 'number' }).notNull().default(0),
  totalKm: numeric('total_km', { mode: 'number' }).notNull().default(0),
  treadMm: numeric('tread_mm', { mode: 'number' }),
  treadCheckedOn: date('tread_checked_on', { mode: 'string' }),
  scrappedOn: date('scrapped_on', { mode: 'string' }),
  scrapReason: text('scrap_reason'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const tyreEvent = pgTable('tyre_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tyreId: uuid('tyre_id').notNull(),
  kind: text('kind').notNull(),
  on: date('on', { mode: 'string' }).notNull(),
  vehicleId: uuid('vehicle_id'),
  position: text('position'),
  odometerKm: numeric('odometer_km', { mode: 'number' }),
  kmRun: numeric('km_run', { mode: 'number' }),
  treadMm: numeric('tread_mm', { mode: 'number' }),
  pressurePsi: numeric('pressure_psi', { mode: 'number' }),
  cost: numeric('cost', { mode: 'number' }),
  reason: text('reason'),
  note: text('note'),
  byUserId: uuid('by_user_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const attendance = pgTable('attendance', {
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  day: date('day', { mode: 'string' }).notNull(),
  status: text('status').notNull(),
  source: text('source').notNull(),
  checkInAt: ts('check_in_at'),
  checkOutAt: ts('check_out_at'),
  note: text('note'),
  markedBy: uuid('marked_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const leaveRequest = pgTable('leave_request', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  kind: text('kind').notNull(),
  fromDay: date('from_day', { mode: 'string' }).notNull(),
  toDay: date('to_day', { mode: 'string' }).notNull(),
  days: integer('days').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('PENDING'),
  decidedBy: uuid('decided_by'),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const leaveAllowance = pgTable('leave_allowance', {
  tenantId: uuid('tenant_id').notNull(),
  kind: text('kind').notNull(),
  daysPerYear: integer('days_per_year').notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const leakageFinding = pgTable('leakage_finding', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  kind: text('kind').notNull(),
  sourceKind: text('source_kind').notNull(),
  sourceId: uuid('source_id').notNull(),
  tripId: uuid('trip_id'),
  customerId: uuid('customer_id'),
  amount: numeric('amount', { mode: 'number' }).notNull(),
  detail: text('detail').notNull(),
  detectedOn: date('detected_on', { mode: 'string' }).notNull(),
  status: text('status').notNull().default('IDENTIFIED'),
  validatedBy: uuid('validated_by'),
  validatedAt: ts('validated_at'),
  validationNote: text('validation_note'),
  recoveredAmount: numeric('recovered_amount', { mode: 'number' }),
  recoveredBy: uuid('recovered_by'),
  recoveredAt: ts('recovered_at'),
  recoveryNote: text('recovery_note'),
  dismissedBy: uuid('dismissed_by'),
  dismissedAt: ts('dismissed_at'),
  dismissReason: text('dismiss_reason'),
  autoResolved: boolean('auto_resolved').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const quotation = pgTable('quotation', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  quoteNo: text('quote_no').notNull(),
  customerId: uuid('customer_id').notNull(),
  origin: text('origin').notNull(),
  destination: text('destination').notNull(),
  goodsSummary: text('goods_summary'),
  vehicleType: text('vehicle_type'),
  weightKg: numeric('weight_kg', { mode: 'number' }),
  amount: numeric('amount', { mode: 'number' }).notNull(),
  rateLaneId: uuid('rate_lane_id'),
  freightSource: text('freight_source').notNull().default('MANUAL'),
  freightDetail: jsonb('freight_detail'),
  validUntil: date('valid_until', { mode: 'string' }).notNull(),
  notes: text('notes'),
  status: text('status').notNull().default('DRAFT'),
  sentAt: ts('sent_at'),
  acceptedAt: ts('accepted_at'),
  declineReason: text('decline_reason'),
  tripId: uuid('trip_id'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const notificationRule = pgTable('notification_rule', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  kinds: text('kinds').array().notNull(),
  recipients: jsonb('recipients').notNull(),
  escalateAfterMinutes: integer('escalate_after_minutes'),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const notification = pgTable('notification', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  alertId: uuid('alert_id').notNull(),
  ruleId: uuid('rule_id').notNull(),
  level: smallint('level').notNull(),
  recipientName: text('recipient_name').notNull(),
  phone: text('phone'),
  email: text('email'),
  channel: text('channel').notNull().default('WHATSAPP'),
  body: text('body').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const bookingTemplate = pgTable('booking_template', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  customerId: uuid('customer_id').notNull(),
  goodsSummary: text('goods_summary'),
  freightAmount: numeric('freight_amount', { mode: 'number' }).notNull(),
  stops: jsonb('stops').notNull(),
  weekdays: smallint('weekdays').array().notNull(),
  startTime: text('start_time').notNull(),
  startsOn: date('starts_on', { mode: 'string' }).notNull(),
  endsOn: date('ends_on', { mode: 'string' }),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

// ---------------------------------------------------------------- stock
export const warehouse = pgTable('warehouse', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const product = pgTable('product', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  sku: text('sku').notNull(),
  name: text('name').notNull(),
  unit: text('unit').notNull(),
  reorderLevel: numeric('reorder_level', { mode: 'number' }),
  averageCost: numeric('average_cost', { mode: 'number' }),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const stockCount = pgTable('stock_count', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  productId: uuid('product_id').notNull(),
  ownership: text('ownership').notNull(),
  systemQty: numeric('system_qty', { mode: 'number' }).notNull(),
  countedQty: numeric('counted_qty', { mode: 'number' }).notNull(),
  note: text('note'),
  status: text('status').notNull().default('PENDING'),
  countedBy: uuid('counted_by').notNull(),
  decidedBy: uuid('decided_by'),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const stockLedger = pgTable('stock_ledger', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  productId: uuid('product_id').notNull(),
  ownership: text('ownership').notNull(),
  kind: text('kind').notNull(),
  qty: numeric('qty', { mode: 'number' }).notNull(),
  balanceAfter: numeric('balance_after', { mode: 'number' }).notNull(),
  unitCost: numeric('unit_cost', { mode: 'number' }),
  reference: text('reference'),
  note: text('note'),
  vehicleId: uuid('vehicle_id'),
  tripId: uuid('trip_id'),
  transferId: uuid('transfer_id'),
  stockCountId: uuid('stock_count_id'),
  idempotencyKey: text('idempotency_key').notNull(),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const stockBalance = pgTable(
  'stock_balance',
  {
    tenantId: uuid('tenant_id').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    productId: uuid('product_id').notNull(),
    ownership: text('ownership').notNull(),
    qty: numeric('qty', { mode: 'number' }).notNull().default(0),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.warehouseId, t.productId, t.ownership] })],
);

export const discount = pgTable('discount', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  percent: numeric('percent', { mode: 'number' }),
  amountPerTruck: numeric('amount_per_truck', { mode: 'number' }),
  tiers: jsonb('tiers').$type<Array<{ fromTrucks: number; percent: number }>>().notNull().default([]),
  implementationPercent: numeric('implementation_percent', { mode: 'number' }),
  months: integer('months'),
  active: boolean('active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const plan = pgTable('plan', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  fleetLimit: integer('fleet_limit').notNull(),
  monthlyPrice: numeric('monthly_price', { mode: 'number' }).notNull(),
  perTruck: boolean('per_truck').notNull().default(false),
  annualPrice: numeric('annual_price', { mode: 'number' }),
  onboardingFee: numeric('onboarding_fee', { mode: 'number' }),
  minTrucks: integer('min_trucks'),
  features: text('features').array().notNull(),
  historyDays: integer('history_days'),
  geofenceLimit: integer('geofence_limit'),
  active: boolean('active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const customerPortalLink = pgTable('customer_portal_link', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  customerId: uuid('customer_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  revokedBy: uuid('revoked_by'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  viewCount: integer('view_count').notNull().default(0),
  lastViewedAt: ts('last_viewed_at'),
});
