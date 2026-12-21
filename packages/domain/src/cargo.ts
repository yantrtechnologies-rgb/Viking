import { z } from 'zod';

/** Phase 3: goods on trips, loading / unloading, discrepancies and proof of delivery. */

export const tripItemSchema = z.object({
  description: z.string().trim().min(2).max(200),
  /** Where the item is picked up and where it is delivered; one loading can feed many drops and vice versa. */
  pickupStopId: z.uuid().optional(),
  stopId: z.uuid().optional(),
  sku: z.string().trim().max(60).optional(),
  hsnCode: z.string().trim().regex(/^[0-9]{4,8}$/, 'HSN codes have 4 to 8 digits').optional(),
  uom: z.string().trim().min(1).max(12).default('NOS'),
  quantity: z.number().positive().max(1e9),
  packages: z.number().int().min(0).max(1e7).optional(),
  weightKg: z.number().min(0).max(1e7).optional(),
  declaredValue: z.number().min(0).max(1e12).optional(),
  fragile: z.boolean().default(false),
  hazardous: z.boolean().default(false),
  handlingNotes: z.string().trim().max(500).optional(),
});

const lineSchema = z.object({
  tripItemId: z.uuid(),
  qtyGood: z.number().min(0).max(1e9),
  qtyDamaged: z.number().min(0).max(1e9).default(0),
  qtyRejected: z.number().min(0).max(1e9).default(0),
  conditionNote: z.string().trim().max(500).optional(),
});

const eventBase = z.object({
  /** Generated on the device before sending, so an offline retry is recorded once. */
  idempotencyKey: z.string().trim().min(8).max(80),
  stopId: z.uuid().optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  remarks: z.string().trim().max(1000).optional(),
  evidenceIds: z.array(z.uuid()).max(30).default([]),
  lines: z.array(lineSchema).min(1).max(500),
});

export const loadingSchema = eventBase.extend({
  /** The driver confirms what was loaded on their truck. */
  driverAcknowledged: z.literal(true, { message: 'The driver must confirm the loaded goods' }),
});

export const unloadingSchema = eventBase.extend({
  recipientName: z.string().trim().min(2).max(120),
  recipientPhone: z.string().trim().max(20).optional(),
});

export const evidenceRequestSchema = z.object({
  kind: z.enum(['PHOTO', 'SIGNATURE', 'DOCUMENT']),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  sizeBytes: z.number().int().min(1).max(25 * 1024 * 1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  capturedAt: z.iso.datetime({ offset: true }).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

export const DISCREPANCY_STATUSES = ['OPEN', 'INVESTIGATING', 'RESOLVED', 'WRITTEN_OFF'] as const;

export const discrepancyUpdateSchema = z
  .object({
    status: z.enum(DISCREPANCY_STATUSES).optional(),
    ownerUserId: z.uuid().optional(),
    note: z.string().trim().min(2).max(2000),
    resolution: z.string().trim().min(2).max(2000).optional(),
    version: z.number().int().positive(),
  })
  .refine((u) => !(u.status === 'RESOLVED' || u.status === 'WRITTEN_OFF') || u.resolution, {
    message: 'Describe how the case was resolved',
    path: ['resolution'],
  });

export const podDecisionSchema = z.object({
  decision: z.enum(['VERIFIED', 'DISPUTED']),
  note: z.string().trim().max(1000).optional(),
});

export type Discrepancy = { kind: 'SHORTAGE' | 'EXCESS' | 'DAMAGE' | 'REJECTION'; quantity: number };

export interface Handover {
  good: number;
  damaged: number;
  rejected: number;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Reconciles one item across every loading and delivery of a trip, so an item can be
 * loaded at several pickups and delivered in parts at several drops.
 *
 * - Damage and refusals are facts of this delivery and are reported straight away.
 * - Excess is reported as soon as more has been handed over in total than was loaded.
 * - Shortage is only known once the item's deliveries are complete (its own delivery
 *   stop, or the trip's last unloading), then whatever is unaccounted for is short.
 * Quantities already reported in earlier cases are not reported again.
 */
export function reconcileItem(input: {
  loaded: number;
  deliveredSoFar: Handover[]; // all deliveries of this item including the current one
  current?: Handover; // the delivery being recorded now, if any
  deliveryComplete: boolean;
  alreadyReported: { SHORTAGE: number; EXCESS: number };
}): Discrepancy[] {
  const out: Discrepancy[] = [];
  if (input.current?.damaged) out.push({ kind: 'DAMAGE', quantity: round3(input.current.damaged) });
  if (input.current?.rejected) out.push({ kind: 'REJECTION', quantity: round3(input.current.rejected) });
  const accounted = input.deliveredSoFar.reduce((s, d) => s + d.good + d.damaged + d.rejected, 0);
  const excess = round3(Math.max(0, accounted - input.loaded) - input.alreadyReported.EXCESS);
  if (excess > 0) out.push({ kind: 'EXCESS', quantity: excess });
  if (input.deliveryComplete) {
    const shortage = round3(Math.max(0, input.loaded - accounted) - input.alreadyReported.SHORTAGE);
    if (shortage > 0) out.push({ kind: 'SHORTAGE', quantity: shortage });
  }
  return out;
}

/**
 * Compares what was loaded with what was handed over for one item. Damaged and rejected
 * goods are reported in their own right; whatever is unaccounted for is a shortage, and
 * more than was loaded is an excess. Pure, so the same rule runs on the phone offline.
 */
export function reconcile(loaded: number, delivered: { good: number; damaged: number; rejected: number }): Discrepancy[] {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const out: Discrepancy[] = [];
  if (delivered.damaged > 0) out.push({ kind: 'DAMAGE', quantity: round(delivered.damaged) });
  if (delivered.rejected > 0) out.push({ kind: 'REJECTION', quantity: round(delivered.rejected) });
  const accounted = delivered.good + delivered.damaged + delivered.rejected;
  const diff = round(loaded - accounted);
  if (diff > 0) out.push({ kind: 'SHORTAGE', quantity: diff });
  if (diff < 0) out.push({ kind: 'EXCESS', quantity: -diff });
  return out;
}
