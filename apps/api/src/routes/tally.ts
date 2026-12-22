import { and, asc, between, desc, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  advanceVoucher,
  creditNoteVoucher,
  invoiceVoucher,
  ledgerXml,
  payoutVoucher,
  receiptVoucher,
  settlementVoucher,
  tallyEnvelope,
  tallyExportSchema,
  tallySettingsSchema,
  voucherXml,
  type LedgerMaster,
  type TallyKind,
  type TallySettings,
  type Voucher,
} from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const tallyRoutes = new Hono<AppEnv>();
tallyRoutes.use('/tally/*', requirePermission('accounts:export'));

const istDate = (col: unknown) => sql<string>`((${col}) at time zone 'Asia/Kolkata')::date`;

async function loadSettings(tx: Tx) {
  const [row] = await tx.select().from(schema.tallySettings);
  return row ?? null;
}

// ------------------------------------------------------------------ settings
tallyRoutes.get('/tally/settings', async (c) => {
  const p = c.get('principal');
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const row = await loadSettings(tx);
    if (row) return { settings: row.settings as TallySettings, version: row.version, saved: true };
    const [billing] = await tx.select({ legalName: schema.billingSettings.legalName }).from(schema.billingSettings);
    // Defaults for a first look; nothing is saved until the accountant confirms the names.
    return { settings: tallySettingsSchema.parse({ companyName: billing?.legalName ?? 'Company' }), version: 0, saved: false };
  });
  return c.json(result);
});

tallyRoutes.put('/tally/settings', async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const { version, ...input } = await parseBody(c, tallySettingsSchema.extend({ version: z.number().int().min(0).default(0) }));
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const current = await loadSettings(tx);
    if ((current?.version ?? 0) !== version) throw new AppError('CONFLICT', 'The Tally settings were changed by someone else; reload and try again');
    const [row] = current
      ? await tx.update(schema.tallySettings).set({ settings: input as never, updatedBy: p.userId, updatedAt: new Date(), version: current.version + 1 }).where(eq(schema.tallySettings.tenantId, tenantId)).returning()
      : await tx.insert(schema.tallySettings).values({ tenantId, settings: input as never, updatedBy: p.userId }).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'tally.settings_saved', entity: 'tenant', entityId: tenantId, before: current?.settings ?? null, after: input });
    return { settings: row!.settings as TallySettings, version: row!.version, saved: true };
  });
  return c.json(result);
});

// ------------------------------------------------------------------ gathering vouchers
interface Gathered {
  vouchers: Voucher[];
  ledgers: Map<string, LedgerMaster>;
}

async function gather(tx: Tx, s: TallySettings, from: string, to: string, kinds: Set<TallyKind>, includeExported: boolean): Promise<Gathered> {
  const out: Gathered = { vouchers: [], ledgers: new Map() };
  const exported = includeExported
    ? new Set<string>()
    : new Set((await tx.select({ kind: schema.tallyExportItem.kind, sourceId: schema.tallyExportItem.sourceId }).from(schema.tallyExportItem)).map((r) => `${r.kind}:${r.sourceId}`));
  const fresh = (kind: TallyKind, id: string) => !exported.has(`${kind}:${id}`);
  const customerLedger = (cust: { name: string; gstin: string | null; billingAddress: string | null }) => {
    out.ledgers.set(`c:${cust.name}`, { name: cust.name, group: s.customerGroup, gstin: cust.gstin, address: cust.billingAddress });
    return cust.name;
  };
  const ownerLedger = (o: { name: string; gstin: string | null; address: string | null; pan: string | null }) => {
    out.ledgers.set(`o:${o.name}`, { name: o.name, group: s.ownerGroup, gstin: o.gstin, address: o.address, pan: o.pan });
    return o.name;
  };
  const customers = new Map((await tx.select().from(schema.customer)).map((c) => [c.id, c]));
  const owners = new Map((await tx.select().from(schema.fleetOwner)).map((o) => [o.id, o]));

  if (kinds.has('INVOICE')) {
    const rows = await tx.select().from(schema.invoice).where(and(eq(schema.invoice.status, 'ISSUED'), between(schema.invoice.invoiceDate, from, to))).orderBy(asc(schema.invoice.invoiceDate), asc(schema.invoice.invoiceNo));
    const trips = rows.length
      ? await tx
          .select({ invoiceId: schema.invoiceTrip.invoiceId, tripNo: schema.trip.tripNo })
          .from(schema.invoiceTrip)
          .innerJoin(schema.trip, and(eq(schema.trip.id, schema.invoiceTrip.tripId), eq(schema.trip.tenantId, schema.invoiceTrip.tenantId)))
          .where(and(inArray(schema.invoiceTrip.invoiceId, rows.map((r) => r.id)), eq(schema.invoiceTrip.active, true)))
      : [];
    for (const i of rows.filter((r) => fresh('INVOICE', r.id))) {
      out.vouchers.push(
        invoiceVoucher(s, { ...i, invoiceNo: i.invoiceNo!, customer: customerLedger(customers.get(i.customerId)!), tripNos: trips.filter((t) => t.invoiceId === i.id).map((t) => t.tripNo) }),
      );
    }
  }
  if (kinds.has('CREDIT_NOTE')) {
    const rows = await tx
      .select({ n: schema.creditNote, invoiceNo: schema.invoice.invoiceNo, reverseCharge: schema.invoice.reverseCharge })
      .from(schema.creditNote)
      .innerJoin(schema.invoice, and(eq(schema.invoice.id, schema.creditNote.invoiceId), eq(schema.invoice.tenantId, schema.creditNote.tenantId)))
      .where(between(schema.creditNote.noteDate, from, to))
      .orderBy(asc(schema.creditNote.noteDate), asc(schema.creditNote.creditNoteNo));
    for (const r of rows.filter((x) => fresh('CREDIT_NOTE', x.n.id))) {
      out.vouchers.push(creditNoteVoucher(s, { ...r.n, invoiceNo: r.invoiceNo!, reverseCharge: r.reverseCharge, customer: customerLedger(customers.get(r.n.customerId)!) }));
    }
  }
  if (kinds.has('RECEIPT')) {
    const rows = await tx.select().from(schema.payment).where(and(eq(schema.payment.status, 'RECEIVED'), between(schema.payment.receivedOn, from, to))).orderBy(asc(schema.payment.receivedOn), asc(schema.payment.receiptNo));
    const allocations = rows.length
      ? await tx
          .select({ paymentId: schema.paymentAllocation.paymentId, invoiceNo: schema.invoice.invoiceNo, amount: schema.paymentAllocation.amount })
          .from(schema.paymentAllocation)
          .innerJoin(schema.invoice, and(eq(schema.invoice.id, schema.paymentAllocation.invoiceId), eq(schema.invoice.tenantId, schema.paymentAllocation.tenantId)))
          .where(and(inArray(schema.paymentAllocation.paymentId, rows.map((r) => r.id)), eq(schema.paymentAllocation.active, true)))
      : [];
    for (const r of rows.filter((x) => fresh('RECEIPT', x.id))) {
      out.vouchers.push(
        receiptVoucher(s, {
          ...r,
          customer: customerLedger(customers.get(r.customerId)!),
          allocations: allocations.filter((a) => a.paymentId === r.id).map((a) => ({ invoiceNo: a.invoiceNo!, amount: a.amount })),
        }),
      );
    }
  }
  if (kinds.has('ADVANCE')) {
    const rows = await tx
      .select()
      .from(schema.fleetOwnerAdvance)
      .where(and(eq(schema.fleetOwnerAdvance.kind, 'ADVANCE'), between(schema.fleetOwnerAdvance.paidOn, from, to)))
      .orderBy(asc(schema.fleetOwnerAdvance.paidOn), asc(schema.fleetOwnerAdvance.createdAt));
    for (const a of rows.filter((x) => fresh('ADVANCE', x.id))) {
      out.vouchers.push(advanceVoucher(s, { ...a, owner: ownerLedger(owners.get(a.ownerId)!), number: `ADV/${a.paidOn.replace(/-/g, '')}/${a.id.slice(0, 6).toUpperCase()}` }));
    }
  }
  if (kinds.has('SETTLEMENT') || kinds.has('PAYOUT')) {
    const rows = await tx
      .select({ st: schema.settlement, approvedOn: istDate(schema.settlement.approvedAt) })
      .from(schema.settlement)
      .where(inArray(schema.settlement.status, ['APPROVED', 'PAID']))
      .orderBy(asc(schema.settlement.approvedAt));
    for (const r of rows) {
      const x = r.st;
      const owner = owners.get(x.ownerId)!;
      const approvedOn = String(r.approvedOn);
      if (kinds.has('SETTLEMENT') && approvedOn >= from && approvedOn <= to && fresh('SETTLEMENT', x.id) && x.gross > 0) {
        out.vouchers.push(settlementVoucher(s, { ...x, settlementNo: x.settlementNo!, date: approvedOn, owner: ownerLedger(owner) }));
      }
      const realPayout = x.status === 'PAID' && x.paidOn && x.payMode && !['NONE', 'CARRIED_FORWARD'].includes(x.payMode) && x.net > 0;
      if (kinds.has('PAYOUT') && realPayout && x.paidOn! >= from && x.paidOn! <= to && fresh('PAYOUT', x.id)) {
        out.vouchers.push(payoutVoucher(s, { id: x.id, settlementNo: x.settlementNo!, paidOn: x.paidOn!, owner: ownerLedger(owner), net: x.net, mode: x.payMode!, reference: x.payReference }));
      }
    }
  }
  return out;
}

/** Items sent to Tally that have since been cancelled or reversed in Viking: the accountant must undo them in Tally. */
async function attention(tx: Tx) {
  const items = await tx.select().from(schema.tallyExportItem);
  if (!items.length) return [];
  const ids = (k: TallyKind) => [...new Set(items.filter((i) => i.kind === k).map((i) => i.sourceId))];
  const out: Array<{ kind: TallyKind; number: string; change: string; reason: string | null }> = [];
  const inv = ids('INVOICE');
  if (inv.length) {
    for (const r of await tx.select({ n: schema.invoice.invoiceNo, reason: schema.invoice.cancelReason }).from(schema.invoice).where(and(inArray(schema.invoice.id, inv), eq(schema.invoice.status, 'CANCELLED')))) {
      out.push({ kind: 'INVOICE', number: r.n!, change: 'Cancelled after it was sent to Tally', reason: r.reason });
    }
  }
  const rec = ids('RECEIPT');
  if (rec.length) {
    for (const r of await tx.select({ n: schema.payment.receiptNo, reason: schema.payment.reverseReason }).from(schema.payment).where(and(inArray(schema.payment.id, rec), eq(schema.payment.status, 'REVERSED')))) {
      out.push({ kind: 'RECEIPT', number: r.n, change: 'Reversed after it was sent to Tally', reason: r.reason });
    }
  }
  const st = ids('SETTLEMENT');
  if (st.length) {
    for (const r of await tx.select({ n: schema.settlement.settlementNo, reason: schema.settlement.cancelReason }).from(schema.settlement).where(and(inArray(schema.settlement.id, st), eq(schema.settlement.status, 'CANCELLED')))) {
      out.push({ kind: 'SETTLEMENT', number: r.n!, change: 'Cancelled after it was sent to Tally', reason: r.reason });
    }
  }
  return out;
}

function summarise(vouchers: Voucher[]) {
  const counts: Record<string, number> = {};
  for (const v of vouchers) counts[v.kind] = (counts[v.kind] ?? 0) + 1;
  return counts;
}

// ------------------------------------------------------------------ preview and export
tallyRoutes.post('/tally/preview', async (c) => {
  const p = c.get('principal');
  const input = await parseBody(c, tallyExportSchema);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const saved = await loadSettings(tx);
    if (!saved) throw new AppError('VALIDATION', 'Confirm the Tally ledger names first');
    const g = await gather(tx, saved.settings as TallySettings, input.from, input.to, new Set(input.kinds), input.includeExported);
    return { counts: summarise(g.vouchers), ledgers: g.ledgers.size, vouchers: g.vouchers.map((v) => ({ kind: v.kind, number: v.number, date: v.date, party: v.party, amount: v.entries.reduce((s, e) => s + Math.max(0, e.amount), 0) })) };
  });
  return c.json(result);
});

tallyRoutes.post('/tally/exports', async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, tallyExportSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const saved = await loadSettings(tx);
    if (!saved) throw new AppError('VALIDATION', 'Confirm the Tally ledger names first');
    // One export at a time per company, so two people cannot send the same vouchers.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`tally:${tenantId}`}))`);
    const s = saved.settings as TallySettings;
    const g = await gather(tx, s, input.from, input.to, new Set(input.kinds), input.includeExported);
    if (!g.vouchers.length) throw new AppError('VALIDATION', input.includeExported ? 'Nothing to export in this period' : 'Nothing new to export in this period');
    const [exp] = await tx
      .insert(schema.tallyExport)
      .values({
        tenantId,
        periodFrom: input.from,
        periodTo: input.to,
        kinds: input.kinds,
        counts: summarise(g.vouchers) as never,
        mastersXml: tallyEnvelope(s.companyName, 'All Masters', [...g.ledgers.values()].map(ledgerXml)),
        vouchersXml: tallyEnvelope(s.companyName, 'Vouchers', g.vouchers.map(voucherXml)),
        createdBy: p.userId,
      })
      .returning();
    const unique = new Map(g.vouchers.map((v) => [`${v.kind}:${v.sourceId}`, v]));
    await tx.insert(schema.tallyExportItem).values([...unique.values()].map((v) => ({ tenantId, exportId: exp!.id, kind: v.kind, sourceId: v.sourceId, number: v.number })));
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'tally.exported', entity: 'tally_export', entityId: exp!.id, after: { ...input, counts: exp!.counts } });
    const { mastersXml, vouchersXml, ...meta } = exp!;
    void mastersXml;
    void vouchersXml;
    return meta;
  });
  return c.json(row, 201);
});

tallyRoutes.get('/tally/exports', async (c) => {
  const p = c.get('principal');
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const items = await tx
      .select({ id: schema.tallyExport.id, periodFrom: schema.tallyExport.periodFrom, periodTo: schema.tallyExport.periodTo, kinds: schema.tallyExport.kinds, counts: schema.tallyExport.counts, createdAt: schema.tallyExport.createdAt, createdBy: schema.appUser.fullName })
      .from(schema.tallyExport)
      .leftJoin(schema.appUser, eq(schema.appUser.id, schema.tallyExport.createdBy))
      .orderBy(desc(schema.tallyExport.createdAt))
      .limit(100);
    return { items, attention: await attention(tx) };
  });
  return c.json(result);
});

/** The two files for Tally: ledgers first, then vouchers. */
tallyRoutes.get('/tally/exports/:id/files', async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const exp = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [row] = await tx.select().from(schema.tallyExport).where(eq(schema.tallyExport.id, id));
    return assertFound(row, 'Export');
  });
  const stamp = `${exp.periodFrom.replace(/-/g, '')}-${exp.periodTo.replace(/-/g, '')}`;
  return c.json({
    files: [
      { name: `viking-ledgers-${stamp}.xml`, content: exp.mastersXml },
      { name: `viking-vouchers-${stamp}.xml`, content: exp.vouchersXml },
    ],
  });
});

