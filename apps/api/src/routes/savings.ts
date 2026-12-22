import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  CATEGORY_SOURCE,
  SAVINGS_CATEGORIES,
  baselineSchema,
  canMove,
  computeRoi,
  fuelSaving,
  fullToFull,
  reportPeriodSchema,
  roiInputsSchema,
  roiScenarioSchema,
  savingsEntrySchema,
  savingsStatusSchema,
  type Baseline,
  type SavingsCategory,
} from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody, pgCode } from '../http.js';
import { todayIst } from '../ledger.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const savingsRoutes = new Hono<AppEnv>();
for (const path of ['/savings', '/savings/*', '/roi/*']) {
  savingsRoutes.use(path, requirePermission('report:read'));
  savingsRoutes.use(path, async (c, next) => {
    if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
    return next();
  });
}

const istDate = (col: unknown) => sql<string>`((${col}) at time zone 'Asia/Kolkata')::date`;
const r2 = (x: number) => Math.round(x * 100) / 100;
const versionOnly = z.object({ version: z.number().int().positive() });

function periodOf(c: { req: { query: (k: string) => string | undefined } }) {
  const today = todayIst();
  const parsed = reportPeriodSchema.safeParse({ from: c.req.query('from') ?? `${today.slice(0, 4)}-01-01`, to: c.req.query('to') ?? today });
  if (!parsed.success) throw new AppError('VALIDATION', parsed.error.issues[0]?.message ?? 'Choose a valid period');
  return parsed.data;
}

/** Calendar months that overlap the period and have ended, as 'YYYY-MM'. */
export function completedMonths(from: string, to: string, today: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number) as [number, number];
  const last = to.slice(0, 7);
  for (;;) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    if (ym > last || ym >= today.slice(0, 7)) break;
    out.push(ym);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}
const monthEnd = (ym: string) => {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** The approved baseline in effect on a date: the latest approved one that started by then. */
async function baselineOn(tx: Tx, date: string) {
  const [b] = await tx
    .select()
    .from(schema.savingsBaseline)
    .where(and(eq(schema.savingsBaseline.status, 'APPROVED'), lte(schema.savingsBaseline.effectiveFrom, date)))
    .orderBy(desc(schema.savingsBaseline.effectiveFrom), desc(schema.savingsBaseline.versionNo))
    .limit(1);
  return b;
}

/** Fuel saved by one truck in one month against the baseline, or null if it cannot be measured. */
async function measureVehicleMonth(tx: Tx, vehicleId: string, ym: string) {
  const b = await baselineOn(tx, monthEnd(ym));
  if (!b) return null;
  const fills = await tx
    .select({ litres: schema.fuelEntry.litres, amount: schema.fuelEntry.amount, odometerKm: schema.fuelEntry.odometerKm, fullTank: schema.fuelEntry.fullTank })
    .from(schema.fuelEntry)
    .where(and(eq(schema.fuelEntry.vehicleId, vehicleId), eq(schema.fuelEntry.status, 'APPROVED'), sql`to_char(${istDate(schema.fuelEntry.filledAt)}, 'YYYY-MM') = ${ym}`))
    .orderBy(asc(schema.fuelEntry.filledAt));
  const m = fullToFull(fills);
  if (!m) return null;
  const baseline = b.metrics as Baseline;
  return { baselineId: b.id, baselineKmpl: baseline.kmPerLitre, ...m, ...fuelSaving(m.km, m.litres, m.pricePerLitre, baseline.kmPerLitre) };
}

// ------------------------------------------------------------------ baselines
savingsRoutes.get('/savings/baselines', async (c) => {
  const p = c.get('principal');
  const items = await withScope(c.get('deps').db, scopeOf(p), (tx) => tx.select().from(schema.savingsBaseline).orderBy(desc(schema.savingsBaseline.versionNo)));
  return c.json({ items });
});

savingsRoutes.post('/savings/baselines', requirePermission('savings:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, baselineSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`baseline:${tenantId}`}))`);
    const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`coalesce(max(${schema.savingsBaseline.versionNo}), 0)::int` }).from(schema.savingsBaseline);
    const [b] = await tx.insert(schema.savingsBaseline).values({ tenantId, versionNo: n + 1, effectiveFrom: input.effectiveFrom, metrics: input, createdBy: p.userId }).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'savings_baseline.created', entity: 'savings_baseline', entityId: b!.id, after: input });
    return b!;
  });
  return c.json(row, 201);
});

async function decideBaseline(c: Context<AppEnv>, to: 'APPROVED' | 'WITHDRAWN') {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { version } = await parseBody(c, versionOnly);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [b] = await tx.select().from(schema.savingsBaseline).where(eq(schema.savingsBaseline.id, id)).for('update');
    assertFound(b, 'Baseline');
    if (b!.version !== version) throw new AppError('CONFLICT', 'Someone else changed this baseline; reload it');
    if (to === 'APPROVED' && b!.status !== 'DRAFT') throw new AppError('CONFLICT', 'Only a draft baseline can be approved');
    if (to === 'WITHDRAWN' && b!.status === 'WITHDRAWN') throw new AppError('CONFLICT', 'This baseline is already withdrawn');
    const [u] = await tx
      .update(schema.savingsBaseline)
      .set({ status: to, ...(to === 'APPROVED' ? { approvedBy: p.userId, approvedAt: new Date() } : {}), version: b!.version + 1 })
      .where(eq(schema.savingsBaseline.id, id))
      .returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: to === 'APPROVED' ? 'savings_baseline.approved' : 'savings_baseline.withdrawn', entity: 'savings_baseline', entityId: id, after: { status: to } });
    return u!;
  });
  return c.json(row);
}
savingsRoutes.post('/savings/baselines/:id/approve', requirePermission('savings:verify'), (c) => decideBaseline(c, 'APPROVED'));
savingsRoutes.post('/savings/baselines/:id/withdraw', requirePermission('savings:verify'), (c) => decideBaseline(c, 'WITHDRAWN'));

// ------------------------------------------------------------------ candidates
interface Candidate {
  category: SavingsCategory;
  sourceId: string;
  sourcePeriod?: string;
  amount: number;
  occurredOn: string;
  label: string;
  basis: string;
}

/** Savings Viking can see in the records that are not yet recorded. */
savingsRoutes.get('/savings/candidates', requirePermission('savings:write'), async (c) => {
  const p = c.get('principal');
  const { from, to } = periodOf(c);
  const today = todayIst();
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const recorded = await tx.select({ kind: schema.savingsEntry.sourceKind, id: schema.savingsEntry.sourceId, period: schema.savingsEntry.sourcePeriod }).from(schema.savingsEntry);
    const taken = new Set(recorded.map((r) => `${r.kind}:${r.id}:${r.period}`));
    const out: Candidate[] = [];

    const fuel = await tx
      .select({ id: schema.fuelEntry.id, amount: schema.fuelEntry.amount, on: istDate(schema.fuelEntry.decidedAt), reg: schema.vehicle.registrationNo, note: schema.fuelEntry.decisionNote })
      .from(schema.fuelEntry)
      .innerJoin(schema.vehicle, and(eq(schema.vehicle.id, schema.fuelEntry.vehicleId), eq(schema.vehicle.tenantId, schema.fuelEntry.tenantId)))
      .where(and(eq(schema.fuelEntry.status, 'REJECTED'), sql`${istDate(schema.fuelEntry.decidedAt)} between ${from} and ${to}`));
    for (const f of fuel)
      out.push({ category: 'FUEL_CLAIM_REJECTED', sourceId: f.id, amount: f.amount, occurredOn: String(f.on), label: `Fuel claim for ${f.reg}`, basis: `Fuel claim of ₹${f.amount} rejected${f.note ? `: ${f.note}` : ''}` });

    const exp = await tx
      .select({ id: schema.expense.id, amount: schema.expense.amount, category: schema.expense.category, on: istDate(schema.expense.decidedAt), note: schema.expense.decisionNote })
      .from(schema.expense)
      .where(and(eq(schema.expense.status, 'REJECTED'), sql`${istDate(schema.expense.decidedAt)} between ${from} and ${to}`));
    for (const e of exp)
      out.push({ category: 'EXPENSE_CLAIM_REJECTED', sourceId: e.id, amount: e.amount, occurredOn: String(e.on), label: `${e.category.toLowerCase().replace(/_/g, ' ')} claim`, basis: `Expense claim of ₹${e.amount} rejected${e.note ? `: ${e.note}` : ''}` });

    const disc = await tx
      .select({ id: schema.discrepancyCase.id, value: schema.discrepancyCase.valueEstimate, kind: schema.discrepancyCase.kind, on: istDate(schema.discrepancyCase.resolvedAt), tripNo: schema.trip.tripNo, resolution: schema.discrepancyCase.resolution })
      .from(schema.discrepancyCase)
      .innerJoin(schema.trip, and(eq(schema.trip.id, schema.discrepancyCase.tripId), eq(schema.trip.tenantId, schema.discrepancyCase.tenantId)))
      .where(and(eq(schema.discrepancyCase.status, 'RESOLVED'), sql`${schema.discrepancyCase.valueEstimate} > 0`, sql`${istDate(schema.discrepancyCase.resolvedAt)} between ${from} and ${to}`));
    for (const d of disc)
      out.push({ category: 'CARGO_LOSS_RECOVERED', sourceId: d.id, amount: d.value!, occurredOn: String(d.on), label: `Goods ${d.kind.toLowerCase()} on ${d.tripNo}`, basis: `Goods valued at ₹${d.value} recovered: ${d.resolution ?? ''}`.trim() });

    const months = completedMonths(from, to, today);
    let noBaseline = false;
    if (months.length) {
      const vehicles = await tx.select({ id: schema.vehicle.id, reg: schema.vehicle.registrationNo }).from(schema.vehicle);
      for (const ym of months) {
        if (!(await baselineOn(tx, monthEnd(ym)))) {
          noBaseline = true;
          continue;
        }
        for (const v of vehicles) {
          if (taken.has(`VEHICLE_MONTH:${v.id}:${ym}`)) continue;
          const m = await measureVehicleMonth(tx, v.id, ym);
          if (!m || m.amount <= 0) continue;
          out.push({
            category: 'FUEL_EFFICIENCY',
            sourceId: v.id,
            sourcePeriod: ym,
            amount: m.amount,
            occurredOn: monthEnd(ym),
            label: `${v.reg}, ${ym}`,
            basis: `${m.km} km on ${m.litres} l (${m.kmpl} km/l) against the baseline ${m.baselineKmpl} km/l, which would have used ${m.expectedLitres} l; ${m.litresSaved} l saved at ₹${m.pricePerLitre}/l`,
          });
        }
      }
    }
    const fresh = out.filter((x) => !taken.has(`${CATEGORY_SOURCE[x.category]}:${x.sourceId}:${x.sourcePeriod ?? ''}`));
    return { items: fresh.sort((a, b) => b.amount - a.amount), noBaseline };
  });
  return c.json(result);
});

// ------------------------------------------------------------------ entries
savingsRoutes.get('/savings', async (c) => {
  const p = c.get('principal');
  const { from, to } = periodOf(c);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const items = await tx
      .select()
      .from(schema.savingsEntry)
      .where(and(gte(schema.savingsEntry.occurredOn, from), lte(schema.savingsEntry.occurredOn, to)))
      .orderBy(desc(schema.savingsEntry.occurredOn), desc(schema.savingsEntry.createdAt));
    const sum = (f: (x: (typeof items)[number]) => boolean) => r2(items.filter(f).reduce((s, x) => s + x.amount, 0));
    return {
      from,
      to,
      items,
      totals: {
        estimated: sum((x) => x.status === 'ESTIMATED'),
        validated: sum((x) => x.status === 'VALIDATED'),
        verified: sum((x) => x.status === 'VERIFIED'),
        rejected: sum((x) => x.status === 'REJECTED'),
      },
      byCategory: SAVINGS_CATEGORIES.map((k) => ({
        category: k,
        verified: sum((x) => x.category === k && x.status === 'VERIFIED'),
        pending: sum((x) => x.category === k && (x.status === 'ESTIMATED' || x.status === 'VALIDATED')),
      })).filter((r) => r.verified || r.pending),
    };
  });
  return c.json(result);
});

savingsRoutes.post('/savings', requirePermission('savings:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, savingsEntrySchema);
  const sourceKind = CATEGORY_SOURCE[input.category];
  try {
    const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
      let baselineId: string | null = null;
      let cap: number | null = null;
      switch (input.category) {
        case 'FUEL_CLAIM_REJECTED': {
          const [f] = await tx.select({ status: schema.fuelEntry.status, amount: schema.fuelEntry.amount }).from(schema.fuelEntry).where(eq(schema.fuelEntry.id, input.sourceId!));
          assertFound(f, 'Fuel entry');
          if (f!.status !== 'REJECTED') throw new AppError('VALIDATION', 'Only a rejected fuel claim is a saving');
          cap = f!.amount;
          break;
        }
        case 'EXPENSE_CLAIM_REJECTED': {
          const [e] = await tx.select({ status: schema.expense.status, amount: schema.expense.amount }).from(schema.expense).where(eq(schema.expense.id, input.sourceId!));
          assertFound(e, 'Expense');
          if (e!.status !== 'REJECTED') throw new AppError('VALIDATION', 'Only a rejected expense claim is a saving');
          cap = e!.amount;
          break;
        }
        case 'CARGO_LOSS_RECOVERED': {
          const [d] = await tx.select({ status: schema.discrepancyCase.status, value: schema.discrepancyCase.valueEstimate }).from(schema.discrepancyCase).where(eq(schema.discrepancyCase.id, input.sourceId!));
          assertFound(d, 'Goods discrepancy');
          if (d!.status !== 'RESOLVED') throw new AppError('VALIDATION', 'Only a resolved discrepancy (goods recovered) is a saving');
          cap = d!.value;
          break;
        }
        case 'FUEL_EFFICIENCY': {
          const [v] = await tx.select({ id: schema.vehicle.id }).from(schema.vehicle).where(eq(schema.vehicle.id, input.sourceId!));
          assertFound(v, 'Vehicle');
          if (input.sourcePeriod! >= todayIst().slice(0, 7)) throw new AppError('VALIDATION', 'Fuel efficiency is measured once the month has ended');
          const m = await measureVehicleMonth(tx, v!.id, input.sourcePeriod!);
          if (!m) throw new AppError('VALIDATION', 'This month cannot be measured: it needs an approved baseline and at least two full-tank fills with odometer readings');
          baselineId = m.baselineId;
          cap = m.amount;
          break;
        }
        case 'OTHER':
          break;
      }
      if (cap !== null && input.amount > cap + 0.005) throw new AppError('VALIDATION', `The saving cannot be more than ₹${cap}, the amount on the record`);
      const [e] = await tx
        .insert(schema.savingsEntry)
        .values({
          tenantId,
          category: input.category,
          sourceKind,
          sourceId: input.sourceId ?? crypto.randomUUID(),
          sourcePeriod: input.sourcePeriod ?? '',
          baselineId,
          amount: input.amount,
          occurredOn: input.occurredOn,
          basis: input.basis,
          recordedBy: p.userId,
        })
        .returning();
      await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'savings.recorded', entity: 'savings_entry', entityId: e!.id, after: input });
      return e!;
    });
    return c.json(row, 201);
  } catch (err) {
    if (pgCode(err) === '23505') throw new AppError('CONFLICT', 'This record is already counted as a saving');
    throw err;
  }
});

savingsRoutes.post('/savings/:id/status', requirePermission('savings:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, savingsStatusSchema);
  if (input.status === 'VERIFIED' && !p.permissions.has('savings:verify')) throw new AppError('FORBIDDEN', 'Missing permission savings:verify');
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [e] = await tx.select().from(schema.savingsEntry).where(eq(schema.savingsEntry.id, id)).for('update');
    assertFound(e, 'Saving');
    if (e!.version !== input.version) throw new AppError('CONFLICT', 'Someone else changed this saving; reload it');
    if (!canMove(e!.status as never, input.status)) throw new AppError('CONFLICT', `A ${e!.status.toLowerCase()} saving cannot be marked ${input.status.toLowerCase()}`);
    if (input.status === 'VERIFIED' && e!.validatedBy === p.userId) throw new AppError('FORBIDDEN', 'Someone other than the person who validated it must verify it');
    const now = new Date();
    const stamp =
      input.status === 'VALIDATED' ? { validatedBy: p.userId, validatedAt: now }
      : input.status === 'VERIFIED' ? { verifiedBy: p.userId, verifiedAt: now }
      : { rejectedBy: p.userId, rejectedAt: now };
    const [u] = await tx
      .update(schema.savingsEntry)
      .set({ status: input.status, ...stamp, note: input.note ?? e!.note, version: e!.version + 1 })
      .where(eq(schema.savingsEntry.id, id))
      .returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: `savings.${input.status.toLowerCase()}`, entity: 'savings_entry', entityId: id, after: { status: input.status, note: input.note } });
    return u!;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ ROI
/** The company's own monthly figures, averaged over the last three complete months, to start the calculator from. */
savingsRoutes.get('/roi/actuals', async (c) => {
  const p = c.get('principal');
  const today = todayIst();
  const t = new Date(`${today}T00:00:00Z`);
  const from = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 3, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0)).toISOString().slice(0, 10);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const one = async (q: Promise<Array<{ v: string | number | null }>>) => Number((await q)[0]?.v ?? 0);
    const [fleetSize, fuel, claims, cargo, freight, verified, pending] = await Promise.all([
      one(tx.select({ v: sql<number>`count(*)::int` }).from(schema.vehicle).where(sql`${schema.vehicle.status} <> 'INACTIVE'`)),
      one(tx.select({ v: sql<string>`sum(${schema.fuelEntry.amount})` }).from(schema.fuelEntry).where(and(eq(schema.fuelEntry.status, 'APPROVED'), sql`${istDate(schema.fuelEntry.filledAt)} between ${from} and ${to}`))),
      one(tx.select({ v: sql<string>`sum(${schema.expense.amount})` }).from(schema.expense).where(and(eq(schema.expense.status, 'APPROVED'), sql`${istDate(schema.expense.incurredAt)} between ${from} and ${to}`))),
      one(tx.select({ v: sql<string>`sum(${schema.discrepancyCase.valueEstimate})` }).from(schema.discrepancyCase).where(and(inArray(schema.discrepancyCase.status, ['OPEN', 'INVESTIGATING', 'WRITTEN_OFF']), sql`${istDate(schema.discrepancyCase.createdAt)} between ${from} and ${to}`))),
      one(tx.select({ v: sql<string>`sum(${schema.trip.freightAmount})` }).from(schema.trip).where(and(inArray(schema.trip.status, ['POD_VERIFIED', 'INVOICED', 'PAID', 'CLOSED']), sql`${istDate(schema.trip.actualEnd)} between ${from} and ${to}`))),
      one(tx.select({ v: sql<string>`sum(${schema.savingsEntry.amount})` }).from(schema.savingsEntry).where(and(eq(schema.savingsEntry.status, 'VERIFIED'), between(from, to)))),
      one(tx.select({ v: sql<string>`sum(${schema.savingsEntry.amount})` }).from(schema.savingsEntry).where(and(inArray(schema.savingsEntry.status, ['ESTIMATED', 'VALIDATED']), between(from, to)))),
    ]);
    const baseline = await baselineOn(tx, today);
    const m = (x: number) => r2(x / 3);
    return {
      from,
      to,
      fleetSize,
      monthlyFuelSpend: m(fuel),
      monthlyClaims: m(claims),
      monthlyCargoLoss: m(cargo),
      monthlyFreight: m(freight),
      verifiedSavingsPerMonth: m(verified),
      pendingSavingsPerMonth: m(pending),
      baseline: baseline ? { versionNo: baseline.versionNo, ...(baseline.metrics as Baseline) } : null,
    };
  });
  return c.json(result);
});
function between(from: string, to: string) {
  return and(gte(schema.savingsEntry.occurredOn, from), lte(schema.savingsEntry.occurredOn, to));
}

const withResults = <T extends { inputs: unknown }>(s: T) => ({ ...s, results: computeRoi(roiInputsSchema.parse(s.inputs)) });

savingsRoutes.get('/roi/scenarios', async (c) => {
  const p = c.get('principal');
  const items = await withScope(c.get('deps').db, scopeOf(p), (tx) => tx.select().from(schema.roiScenario).orderBy(desc(schema.roiScenario.updatedAt)));
  return c.json({ items: items.map(withResults) });
});

savingsRoutes.post('/roi/scenarios', requirePermission('savings:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, roiScenarioSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [s] = await tx.insert(schema.roiScenario).values({ tenantId, name: input.name, inputs: input.inputs, createdBy: p.userId }).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'roi_scenario.created', entity: 'roi_scenario', entityId: s!.id, after: input });
    return s!;
  });
  return c.json(withResults(row), 201);
});

savingsRoutes.put('/roi/scenarios/:id', requirePermission('savings:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, roiScenarioSchema.extend({ version: z.number().int().positive() }));
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [u] = await tx
      .update(schema.roiScenario)
      .set({ name: input.name, inputs: input.inputs, updatedAt: new Date(), version: sql`${schema.roiScenario.version} + 1` })
      .where(and(eq(schema.roiScenario.id, id), eq(schema.roiScenario.version, input.version)))
      .returning();
    if (!u) {
      const [exists] = await tx.select({ id: schema.roiScenario.id }).from(schema.roiScenario).where(eq(schema.roiScenario.id, id));
      assertFound(exists, 'Scenario');
      throw new AppError('CONFLICT', 'Someone else changed this scenario; reload it');
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'roi_scenario.updated', entity: 'roi_scenario', entityId: id, after: { name: input.name, inputs: input.inputs } });
    return u;
  });
  return c.json(withResults(row));
});

savingsRoutes.delete('/roi/scenarios/:id', requirePermission('savings:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [d] = await tx.delete(schema.roiScenario).where(eq(schema.roiScenario.id, id)).returning({ id: schema.roiScenario.id });
    assertFound(d, 'Scenario');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'roi_scenario.deleted', entity: 'roi_scenario', entityId: id });
  });
  return c.body(null, 204);
});
