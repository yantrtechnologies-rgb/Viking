/**
 * Stock: spare parts and consumables the company keeps in its stores, and goods it holds for
 * customers. Every movement is a line in the stock ledger; the quantity in hand is the sum of
 * those lines and can never go below zero.
 *
 * Company stock has a value (weighted average cost). Goods held for a customer ("custody")
 * are counted but never valued, because they are not the company's property.
 */
import { z } from 'zod';

export const STOCK_OWNERSHIPS = ['COMPANY', 'CUSTODY'] as const;
export type StockOwnership = (typeof STOCK_OWNERSHIPS)[number];
export const STOCK_MOVE_KINDS = ['RECEIPT', 'ISSUE', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT'] as const;
export type StockMoveKind = (typeof STOCK_MOVE_KINDS)[number];
export const STOCK_COUNT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export const STOCK_UNITS = ['PIECE', 'LITRE', 'KG', 'METRE', 'SET', 'BOX', 'TONNE'] as const;

const qty = z.number().positive().max(1e7).multipleOf(0.001);
const key = z.string().trim().min(8).max(80);

export const warehouseSchema = z.object({
  name: z.string().trim().min(2).max(80),
  branchId: z.uuid(),
  active: z.boolean().default(true),
});

export const productSchema = z.object({
  sku: z.string().trim().min(1).max(40).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  unit: z.enum(STOCK_UNITS),
  /** Tell the office when company stock across all stores falls to this or below. */
  reorderLevel: z.number().min(0).max(1e7).nullable(),
  active: z.boolean().default(true),
});

const line = z.object({
  warehouseId: z.uuid(),
  productId: z.uuid(),
  ownership: z.enum(STOCK_OWNERSHIPS).default('COMPANY'),
  qty,
  reference: z.string().trim().max(80).optional(),
  note: z.string().trim().max(500).optional(),
  /** Made up by the screen once per form, so pressing Save twice records one movement. */
  idempotencyKey: key,
});

export const stockReceiveSchema = line
  .extend({ unitCost: z.number().min(0).max(1e9).optional() })
  .refine((r) => r.ownership === 'CUSTODY' || r.unitCost !== undefined, { message: 'Enter what each unit cost', path: ['unitCost'] })
  .refine((r) => r.ownership === 'COMPANY' || r.unitCost === undefined, { message: "Goods held for a customer have no cost in your books", path: ['unitCost'] });

export const stockIssueSchema = line.extend({ vehicleId: z.uuid().optional(), tripId: z.uuid().optional() });

export const stockTransferSchema = line
  .omit({ warehouseId: true })
  .extend({ fromWarehouseId: z.uuid(), toWarehouseId: z.uuid() })
  .refine((t) => t.fromWarehouseId !== t.toWarehouseId, { message: 'Choose two different stores', path: ['toWarehouseId'] });

export const stockCountSchema = z.object({
  warehouseId: z.uuid(),
  productId: z.uuid(),
  ownership: z.enum(STOCK_OWNERSHIPS).default('COMPANY'),
  countedQty: z.number().min(0).max(1e7).multipleOf(0.001),
  note: z.string().trim().max(500).optional(),
});
export const stockCountDecisionSchema = z.object({ note: z.string().trim().max(500).optional() });

/** Rounds a quantity to the three decimals the ledger keeps. */
export const roundQty = (n: number) => Math.round(n * 1000) / 1000;
const roundMoney = (n: number) => Math.round(n * 100) / 100;

/**
 * Weighted average cost after a receipt of company stock. `onHand` is the company quantity in
 * every store before the receipt.
 */
export function averageCostAfterReceipt(onHand: number, averageCost: number | null, receivedQty: number, unitCost: number): number {
  if (onHand <= 0 || averageCost === null) return roundMoney(unitCost);
  return roundMoney((onHand * averageCost + receivedQty * unitCost) / (onHand + receivedQty));
}

export const stockValue = (qtyOnHand: number, averageCost: number | null) => roundMoney(qtyOnHand * (averageCost ?? 0));

/** Company stock at or below its reorder level. */
export const isLowStock = (companyQty: number, reorderLevel: number | null) => reorderLevel !== null && companyQty <= reorderLevel;
