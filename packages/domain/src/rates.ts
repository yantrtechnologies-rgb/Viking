import { z } from 'zod';

/**
 * Phase 4: freight rate cards.
 *
 * A rate card holds lanes (from a place, to a place, optionally for one truck type) with a
 * charge basis: a fixed amount per trip, an amount per tonne (on the goods' weight), or an
 * amount per kilometre (on the lane's agreed distance). A lane can set a minimum charge and
 * a charge for each delivery beyond the first.
 *
 * A customer's own card wins over the standard card (one with no customer); a lane for the
 * trip's truck type wins over a lane for any truck. Cards apply between their dates.
 */
export const RATE_BASES = ['PER_TRIP', 'PER_TONNE', 'PER_KM'] as const;
export type RateBasis = (typeof RATE_BASES)[number];

const place = z.string().trim().min(2).max(120);

export const rateCardSchema = z
  .object({
    customerId: z.uuid().optional(),
    name: z.string().trim().min(2).max(120),
    validFrom: z.iso.date(),
    validTo: z.iso.date().optional(),
    notes: z.string().trim().max(1000).optional(),
    /** Detention: free waiting hours at loading and at unloading, and the charge per day (or part) beyond. */
    detentionFreeHours: z.number().int().min(0).max(720).optional(),
    detentionPerDay: z.number().positive().max(1_000_000).optional(),
  })
  .refine((c) => !c.validTo || c.validTo >= c.validFrom, { message: 'The card ends before it starts', path: ['validTo'] })
  .refine((c) => (c.detentionFreeHours === undefined) === (c.detentionPerDay === undefined), { message: 'Enter both the free hours and the charge per day, or neither', path: ['detentionPerDay'] });

export const rateCardUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    validFrom: z.iso.date().optional(),
    validTo: z.iso.date().nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
    /** null switches detention off for this card. */
    detentionFreeHours: z.number().int().min(0).max(720).nullable().optional(),
    detentionPerDay: z.number().positive().max(1_000_000).nullable().optional(),
    version: z.number().int().positive(),
  })
  .refine((c) => (c.detentionFreeHours ?? null) === null ? (c.detentionPerDay ?? null) === null : (c.detentionPerDay ?? null) !== null, {
    message: 'Enter both the free hours and the charge per day, or neither',
    path: ['detentionPerDay'],
  });

export const rateLaneSchema = z
  .object({
    origin: place,
    destination: place,
    vehicleType: z.string().trim().min(1).max(60).optional(),
    basis: z.enum(RATE_BASES),
    rate: z.number().positive().max(1e8),
    minCharge: z.number().min(0).max(1e8).optional(),
    distanceKm: z.number().positive().max(10000).optional(),
    extraStopCharge: z.number().min(0).max(1e7).optional(),
  })
  .refine((l) => l.basis !== 'PER_KM' || l.distanceKm !== undefined, { message: 'Enter the lane distance for a per-kilometre rate', path: ['distanceKm'] })
  .refine((l) => placeKey(l.origin) !== placeKey(l.destination), { message: 'The lane must go somewhere', path: ['destination'] });

export const rateQuoteSchema = z.object({
  customerId: z.uuid().optional(),
  origin: place,
  destination: place,
  vehicleType: z.string().trim().max(60).optional(),
  weightKg: z.number().positive().max(1e7).optional(),
  deliveries: z.number().int().min(1).max(30).default(1),
  date: z.iso.date().optional(),
});

/** "Kolkata ", "KOLKATA." and "kolkata" are the same place. */
export function placeKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface RateLane {
  id: string;
  cardId: string;
  cardName: string;
  customerId: string | null;
  validFrom: string;
  vehicleType: string | null;
  basis: RateBasis;
  rate: number;
  minCharge: number | null;
  distanceKm: number | null;
  extraStopCharge: number | null;
}

/** The best lane for a trip among lanes already matched on places and dates. */
export function pickLane<T extends Pick<RateLane, 'customerId' | 'vehicleType' | 'validFrom'>>(lanes: T[], want: { customerId?: string | null; vehicleType?: string | null }): T | null {
  const vt = want.vehicleType?.trim().toLowerCase() ?? null;
  const usable = lanes.filter((l) => (l.customerId === null || l.customerId === (want.customerId ?? null)) && (l.vehicleType === null || (vt !== null && l.vehicleType.toLowerCase() === vt)));
  const score = (l: T) => (l.customerId ? 2 : 0) + (l.vehicleType ? 1 : 0);
  usable.sort((a, b) => score(b) - score(a) || b.validFrom.localeCompare(a.validFrom));
  return usable[0] ?? null;
}

export interface FreightQuote {
  amount: number;
  lines: Array<{ label: string; amount: number }>;
}

const paise = (x: number) => Math.round(x * 100);

/** Prices a trip on a lane; null with a reason when the lane needs something the trip lacks. */
export function priceLane(lane: Pick<RateLane, 'basis' | 'rate' | 'minCharge' | 'distanceKm' | 'extraStopCharge'>, trip: { weightKg?: number | null; deliveries?: number }): FreightQuote | { missing: string } {
  const lines: FreightQuote['lines'] = [];
  let base: number;
  if (lane.basis === 'PER_TRIP') {
    base = paise(lane.rate);
    lines.push({ label: 'Freight for the trip', amount: base / 100 });
  } else if (lane.basis === 'PER_TONNE') {
    if (!trip.weightKg) return { missing: 'the weight of the goods' };
    const tonnes = trip.weightKg / 1000;
    base = Math.round(tonnes * paise(lane.rate));
    lines.push({ label: `${tonnes.toLocaleString('en-IN', { maximumFractionDigits: 3 })} t at ₹${lane.rate} a tonne`, amount: base / 100 });
  } else {
    base = Math.round((lane.distanceKm ?? 0) * paise(lane.rate));
    lines.push({ label: `${lane.distanceKm} km at ₹${lane.rate} a km`, amount: base / 100 });
  }
  if (lane.minCharge && base < paise(lane.minCharge)) {
    lines.push({ label: `Raised to the minimum charge of ₹${lane.minCharge}`, amount: (paise(lane.minCharge) - base) / 100 });
    base = paise(lane.minCharge);
  }
  const extra = Math.max(0, (trip.deliveries ?? 1) - 1);
  let total = base;
  if (extra && lane.extraStopCharge) {
    const add = extra * paise(lane.extraStopCharge);
    lines.push({ label: `${extra} extra ${extra === 1 ? 'delivery' : 'deliveries'} at ₹${lane.extraStopCharge}`, amount: add / 100 });
    total += add;
  }
  return { amount: total / 100, lines };
}

// ------------------------------------------------------------------ bulk lane import
export type RateLaneInput = z.infer<typeof rateLaneSchema>;

/** One price per lane and truck type on a card: the same key the database keeps unique. */
export function laneKey(l: { origin: string; destination: string; vehicleType?: string | null }): string {
  return `${placeKey(l.origin)}|${placeKey(l.destination)}|${(l.vehicleType ?? '').trim().toLowerCase()}`;
}

export const LANE_IMPORT_COLUMNS = ['From', 'To', 'Truck type', 'Charged', 'Rate', 'Minimum charge', 'Distance (km)', 'Extra delivery charge'] as const;

export interface LaneImportRow {
  /** Line number in the file, counting the header. */
  line: number;
  lane?: RateLaneInput;
  error?: string;
}

const HEADER_NAMES: Record<string, keyof RateLaneInput> = {
  from: 'origin', origin: 'origin', 'from place': 'origin', pickup: 'origin',
  to: 'destination', destination: 'destination', 'to place': 'destination', delivery: 'destination',
  'truck type': 'vehicleType', truck: 'vehicleType', 'vehicle type': 'vehicleType',
  charged: 'basis', basis: 'basis', 'charged by': 'basis', per: 'basis',
  rate: 'rate', amount: 'rate', price: 'rate',
  'minimum charge': 'minCharge', minimum: 'minCharge', 'min charge': 'minCharge',
  'distance km': 'distanceKm', 'distance (km)': 'distanceKm', distance: 'distanceKm', km: 'distanceKm',
  'extra delivery charge': 'extraStopCharge', 'extra delivery': 'extraStopCharge', 'extra stop charge': 'extraStopCharge', 'extra stop': 'extraStopCharge',
};

function basisOf(v: string): RateBasis | null {
  const k = v.toLowerCase().replace(/[^a-z]/g, '');
  if (['pertrip', 'trip', 'fixed', 'lumpsum'].includes(k)) return 'PER_TRIP';
  if (['pertonne', 'tonne', 'perton', 'ton', 'mt', 'permt'].includes(k)) return 'PER_TONNE';
  if (['perkm', 'km', 'perkilometre', 'perkilometer', 'kilometre', 'kilometer'].includes(k)) return 'PER_KM';
  return null;
}

/** "₹1,50,000.50", "1500/-" and "1500" are all 1500(.5). */
function amountOf(v: string): number | null {
  const s = v.replace(/[₹,\s]|rs\.?|inr|\/-/gi, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/** Splits CSV or tab-separated text (as pasted from Excel) into rows, honouring quotes. */
export function splitDelimited(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, '');
  const firstLine = body.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes('\t') ? '\t' : firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell.trim() !== '' || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

/**
 * Reads lanes from a spreadsheet saved as CSV, or cells pasted from one. The first row names the
 * columns (From, To, Truck type, Charged, Rate, Minimum charge, Distance (km), Extra delivery
 * charge; other spellings are understood). Each row comes back as a lane or with what is wrong
 * with it, so nothing is saved until every row reads cleanly.
 */
export function parseLaneImport(text: string): { rows: LaneImportRow[]; error?: string } {
  const all = splitDelimited(text);
  const headerAt = all.findIndex((r) => r.some((c) => c !== ''));
  if (headerAt < 0) return { rows: [], error: 'The file is empty' };
  const header = all[headerAt]!.map((h) => HEADER_NAMES[h.toLowerCase().replace(/\s+/g, ' ').replace(/[*:]/g, '').trim()]);
  for (const need of ['origin', 'destination', 'rate'] as const) {
    if (!header.includes(need)) {
      return { rows: [], error: `The first row must name the columns; “${need === 'origin' ? 'From' : need === 'destination' ? 'To' : 'Rate'}” is missing. Columns: ${LANE_IMPORT_COLUMNS.join(', ')}.` };
    }
  }
  const rows: LaneImportRow[] = [];
  const seen = new Map<string, number>();
  for (let i = headerAt + 1; i < all.length; i++) {
    const cells = all[i]!;
    if (cells.every((c) => c === '')) continue;
    const line = i + 1;
    const get = (k: keyof RateLaneInput) => {
      const at = header.indexOf(k);
      return at < 0 ? '' : (cells[at] ?? '').trim();
    };
    const raw: Record<string, unknown> = { origin: get('origin'), destination: get('destination') };
    const problems: string[] = [];
    if (get('vehicleType')) raw.vehicleType = get('vehicleType');
    const basisText = get('basis');
    const basis = basisText ? basisOf(basisText) : 'PER_TRIP';
    if (!basis) problems.push(`“${basisText}” is not a way of charging: use per trip, per tonne or per km`);
    else raw.basis = basis;
    for (const k of ['rate', 'minCharge', 'distanceKm', 'extraStopCharge'] as const) {
      const v = get(k);
      if (!v) continue;
      const n = amountOf(v);
      if (Number.isNaN(n)) problems.push(`“${v}” is not a number`);
      else if (n !== null) raw[k] = n;
    }
    if (raw.rate === undefined && !problems.length) problems.push('The rate is missing');
    if (!problems.length) {
      const parsed = rateLaneSchema.safeParse(raw);
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        const field = String(issue.path[0] ?? '');
        const label: Record<string, string> = { origin: 'From', destination: 'To', rate: 'Rate', minCharge: 'Minimum charge', distanceKm: 'Distance', extraStopCharge: 'Extra delivery charge', vehicleType: 'Truck type' };
        problems.push(issue.code === 'custom' ? issue.message : `${label[field] ?? field}: ${issue.code === 'too_small' && field !== 'origin' && field !== 'destination' ? 'must be more than zero' : 'missing or not valid'}`);
      } else {
        const key = laneKey(parsed.data);
        const earlier = seen.get(key);
        if (earlier) problems.push(`The same lane and truck type is already on line ${earlier}`);
        else {
          seen.set(key, line);
          rows.push({ line, lane: parsed.data });
          continue;
        }
      }
    }
    rows.push({ line, error: problems.join('; ') });
  }
  if (!rows.length) return { rows, error: 'There are no lanes under the column names' };
  if (rows.length > 500) return { rows, error: 'At most 500 lanes at a time; split the file' };
  return { rows };
}
