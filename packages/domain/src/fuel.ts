import { z } from 'zod';

/** Phase 4: fuel and expenses, and the fuel anomaly checks (spec section 11). */

export const FUEL_TYPES = ['DIESEL', 'PETROL', 'CNG', 'LNG', 'ADBLUE'] as const;
export const EXPENSE_CATEGORIES = [
  'TOLL',
  'PARKING',
  'LOADING_CHARGES',
  'UNLOADING_CHARGES',
  'DRIVER_ALLOWANCE',
  'HELPER_ALLOWANCE',
  'REPAIR',
  'POLICE_RTO',
  'WEIGHBRIDGE',
  'OTHER',
] as const;

export const fuelEntrySchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(80),
    vehicleId: z.uuid(),
    tripId: z.uuid().optional(),
    source: z.enum(['MANUAL', 'FUEL_CARD', 'SENSOR']).default('MANUAL'),
    fuelType: z.enum(FUEL_TYPES).default('DIESEL'),
    litres: z.number().positive().max(2000),
    pricePerLitre: z.number().positive().max(500),
    amount: z.number().positive().max(1_000_000),
    odometerKm: z.number().min(0).max(10_000_000).optional(),
    fullTank: z.boolean().default(true),
    stationName: z.string().trim().max(120).optional(),
    receiptNo: z.string().trim().max(60).optional(),
    fuelCardLast4: z.string().regex(/^[0-9]{4}$/, 'last 4 digits only').optional(),
    filledAt: z.iso.datetime({ offset: true }),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    receiptEvidenceId: z.uuid().optional(),
  })
  .refine((f) => Math.abs(f.amount - f.litres * f.pricePerLitre) <= Math.max(5, f.amount * 0.02), {
    message: 'Amount does not match litres × price per litre',
    path: ['amount'],
  });

export const expenseSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(80),
    tripId: z.uuid().optional(),
    vehicleId: z.uuid().optional(),
    category: z.enum(EXPENSE_CATEGORIES),
    amount: z.number().positive().max(10_000_000),
    description: z.string().trim().max(500).optional(),
    incurredAt: z.iso.datetime({ offset: true }),
    paidBy: z.enum(['DRIVER_CASH', 'COMPANY', 'FASTAG', 'FLEET_OWNER']).default('DRIVER_CASH'),
    recoverable: z.boolean().default(false),
    receiptEvidenceId: z.uuid().optional(),
  })
  .refine((e) => e.tripId || e.vehicleId, { message: 'Link the expense to a trip or a vehicle', path: ['tripId'] });

export const decisionSchema = z
  .object({
    decision: z.enum(['APPROVED', 'REJECTED']),
    note: z.string().trim().max(500).optional(),
    version: z.number().int().positive(),
  })
  .refine((d) => d.decision === 'APPROVED' || (d.note && d.note.length >= 3), { message: 'Give a reason for rejecting', path: ['note'] });

// ------------------------------------------------------------------ anomaly checks
export type FuelAnomalyCode =
  | 'DUPLICATE_RECEIPT'
  | 'EXCEEDS_TANK'
  | 'ODOMETER_BACKWARDS'
  | 'LOW_MILEAGE'
  | 'PRICE_OUT_OF_RANGE'
  | 'FAR_FROM_TRUCK';

export interface FuelAnomaly {
  code: FuelAnomalyCode;
  detail: string;
}

export interface FuelContext {
  tankLitres: number | null;
  expectedKmpl: number | null;
  /** Previous fills of the same truck, newest first. */
  previous: Array<{ filledAt: string; litres: number; amount: number; odometerKm: number | null; receiptNo: string | null; fullTank: boolean; pricePerLitre: number }>;
  /** Distance in km between the fill location and the truck's GPS position at that time, when both are known. */
  distanceFromTruckKm?: number | null;
}

/**
 * Flags fills that need a second look. These are prompts for review, not findings:
 * a manager approves or rejects with a note, and nothing is concluded automatically.
 */
export function fuelAnomalies(
  f: { litres: number; amount: number; pricePerLitre: number; odometerKm?: number; receiptNo?: string; filledAt: string },
  ctx: FuelContext,
): FuelAnomaly[] {
  const out: FuelAnomaly[] = [];
  const t = Date.parse(f.filledAt);
  const dup = ctx.previous.find(
    (p) =>
      (f.receiptNo && p.receiptNo && p.receiptNo.toUpperCase() === f.receiptNo.toUpperCase()) ||
      (Math.abs(Date.parse(p.filledAt) - t) < 30 * 60_000 && Math.abs(p.amount - f.amount) < 1 && Math.abs(p.litres - f.litres) < 0.1),
  );
  if (dup) out.push({ code: 'DUPLICATE_RECEIPT', detail: 'Same receipt, or the same amount within 30 minutes, already recorded for this truck' });

  if (ctx.tankLitres && f.litres > ctx.tankLitres * 1.05) {
    out.push({ code: 'EXCEEDS_TANK', detail: `${f.litres} L is more than the ${ctx.tankLitres} L tank` });
  }

  const lastOdo = ctx.previous.find((p) => p.odometerKm !== null && Date.parse(p.filledAt) < t);
  if (f.odometerKm !== undefined && lastOdo?.odometerKm != null) {
    if (f.odometerKm < lastOdo.odometerKm) {
      out.push({ code: 'ODOMETER_BACKWARDS', detail: `Odometer ${f.odometerKm} km is below the previous ${lastOdo.odometerKm} km` });
    } else if (ctx.expectedKmpl && lastOdo.fullTank) {
      // Full-to-full method: km driven since the last full tank divided by the fuel that refills it.
      const km = f.odometerKm - lastOdo.odometerKm;
      const kmpl = km / f.litres;
      if (km > 50 && kmpl < ctx.expectedKmpl * 0.75) {
        out.push({ code: 'LOW_MILEAGE', detail: `${kmpl.toFixed(2)} km/l against an expected ${ctx.expectedKmpl} km/l` });
      }
    }
  }

  const recent = ctx.previous.slice(0, 10).map((p) => p.pricePerLitre);
  if (recent.length >= 3) {
    const avg = recent.reduce((s, x) => s + x, 0) / recent.length;
    if (Math.abs(f.pricePerLitre - avg) > avg * 0.15) {
      out.push({ code: 'PRICE_OUT_OF_RANGE', detail: `₹${f.pricePerLitre}/L against a recent average of ₹${avg.toFixed(2)}/L` });
    }
  }

  if (ctx.distanceFromTruckKm != null && ctx.distanceFromTruckKm > 2) {
    out.push({ code: 'FAR_FROM_TRUCK', detail: `Filled ${ctx.distanceFromTruckKm.toFixed(1)} km from where the truck's GPS placed it` });
  }
  return out;
}

/** Great-circle distance in km. */
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
