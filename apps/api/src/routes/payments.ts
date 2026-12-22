import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  ageingBucket,
  AGEING_BUCKETS,
  allocateOldestFirst,
  allocateSchema,
  amountInWords,
  AppError,
  computeInvoice,
  creditNoteSchema,
  paymentSchema,
  reversePaymentSchema,
  type GstRegime,
} from '@viking/domain';
import type { AppEnv, Principal } from '../context.js';
import { assertFound, idParam, parseBody, onceOnly } from '../http.js';
import { invoiceBalances, nextDocumentNumber, syncTripsWithInvoices, todayIst } from '../ledger.js';
import { scopeOf, tenantOf } from '../middleware.js';

export const paymentRoutes = new Hono<AppEnv>();

type Perm = 'invoice:read' | 'invoice:issue' | 'payment:write';
function need(p: Principal, perm: Perm) {
  if (!p.tenantId || p.fleetOwnerId || !p.permissions.has(perm)) throw new AppError('FORBIDDEN', `Missing permission ${perm}`);
}

const paise = (x: number) => Math.round(x * 100);
const RECEIPT_SERIES = 'RECEIPT';

/** Open issued invoices of a customer, oldest first, with what is still due. */
async function openInvoices(tx: Tx, customerId: string) {
  const rows = await tx
    .select({ id: schema.invoice.id, invoiceNo: schema.invoice.invoiceNo, invoiceDate: schema.invoice.invoiceDate, dueDate: schema.invoice.dueDate, total: schema.invoice.total })
    .from(schema.invoice)
    .where(and(eq(schema.invoice.customerId, customerId), eq(schema.invoice.status, 'ISSUED')))
    .orderBy(asc(schema.invoice.invoiceDate), asc(schema.invoice.invoiceNo));
  const balances = await invoiceBalances(tx, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, ...balances.get(r.id)! })).filter((r) => r.balance > 0);
}

/** Checks a split against what each invoice still owes and what the payment has left. */
async function checkAllocations(tx: Tx, customerId: string, allocations: Array<{ invoiceId: string; amount: number }>, available: number) {
  const open = await openInvoices(tx, customerId);
  const seen = new Set<string>();
  let sum = 0;
  for (const a of allocations) {
    if (seen.has(a.invoiceId)) throw new AppError('VALIDATION', 'Each invoice can appear once in a split');
    seen.add(a.invoiceId);
    const inv = open.find((o) => o.id === a.invoiceId);
    if (!inv) throw new AppError('VALIDATION', 'Payments can only settle open, issued invoices of the same customer');
    if (paise(a.amount) > paise(inv.balance)) throw new AppError('VALIDATION', `Invoice ${inv.invoiceNo} has only ₹${inv.balance.toFixed(2)} due`);
    sum += paise(a.amount);
  }
  if (sum > paise(available)) throw new AppError('VALIDATION', `The split adds up to ₹${(sum / 100).toFixed(2)}, more than the ₹${available.toFixed(2)} available`);
}

async function allocatedOf(tx: Tx, paymentId: string) {
  const [r] = await tx
    .select({ sum: sql<string>`coalesce(sum(${schema.paymentAllocation.amount}), 0)` })
    .from(schema.paymentAllocation)
    .where(and(eq(schema.paymentAllocation.paymentId, paymentId), eq(schema.paymentAllocation.active, true)));
  return Number(r?.sum ?? 0);
}

async function paymentView(tx: Tx, id: string) {
  const [p] = await tx.select().from(schema.payment).where(eq(schema.payment.id, id));
  const payment = assertFound(p, 'Payment');
  const allocations = await tx
    .select({ id: schema.paymentAllocation.id, invoiceId: schema.paymentAllocation.invoiceId, invoiceNo: schema.invoice.invoiceNo, amount: schema.paymentAllocation.amount, active: schema.paymentAllocation.active })
    .from(schema.paymentAllocation)
    .innerJoin(schema.invoice, and(eq(schema.invoice.id, schema.paymentAllocation.invoiceId), eq(schema.invoice.tenantId, schema.paymentAllocation.tenantId)))
    .where(eq(schema.paymentAllocation.paymentId, id))
    .orderBy(asc(schema.invoice.invoiceNo));
  const allocated = allocations.filter((a) => a.active).reduce((s, a) => s + paise(a.amount), 0) / 100;
  const unallocated = payment.status === 'RECEIVED' ? (paise(payment.amount + payment.tdsAmount) - paise(allocated)) / 100 : 0;
  return { ...payment, allocations, allocated, unallocated };
}

// ------------------------------------------------------------------ record a payment
paymentRoutes.post('/payments', async (c) => {
  const p = c.get('principal');
  need(p, 'payment:write');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, paymentSchema);
  if (input.receivedOn > todayIst()) throw new AppError('VALIDATION', 'The date received cannot be in the future');
  const result = await onceOnly(() => withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [dup] = await tx.select({ id: schema.payment.id }).from(schema.payment).where(eq(schema.payment.idempotencyKey, input.idempotencyKey));
    if (dup) return { view: await paymentView(tx, dup.id), replay: true };
    const [cu] = await tx.select().from(schema.customer).where(eq(schema.customer.id, input.customerId)).for('update');
    assertFound(cu, 'Customer');
    const available = input.amount + input.tdsAmount;
    const allocations = input.allocations ?? allocateOldestFirst(available, await openInvoices(tx, input.customerId));
    await checkAllocations(tx, input.customerId, allocations, available);

    const receiptNo = await nextDocumentNumber(tx, tenantId, RECEIPT_SERIES, 'RCP', input.receivedOn);
    const [row] = await tx
      .insert(schema.payment)
      .values({
        tenantId,
        receiptNo,
        idempotencyKey: input.idempotencyKey,
        customerId: input.customerId,
        receivedOn: input.receivedOn,
        mode: input.mode,
        reference: input.reference,
        amount: input.amount,
        tdsAmount: input.tdsAmount,
        notes: input.notes,
        createdBy: p.userId,
      })
      .returning();
    const payment = row!;
    if (allocations.length) {
      await tx.insert(schema.paymentAllocation).values(allocations.map((a) => ({ tenantId, paymentId: payment.id, invoiceId: a.invoiceId, amount: a.amount, createdBy: p.userId })));
    }
    await syncTripsWithInvoices(tx, tenantId, p.userId, allocations.map((a) => a.invoiceId), `Paid, receipt ${receiptNo}`);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'payment.received', entity: 'payment', entityId: payment.id, after: { receiptNo, amount: input.amount, tdsAmount: input.tdsAmount, allocations } });
    await enqueueEvent(tx, tenantId, 'payment.received', { paymentId: payment.id, receiptNo, amount: input.amount, tdsAmount: input.tdsAmount });
    return { view: await paymentView(tx, payment.id), replay: false };
  }));
  return c.json(result.view, result.replay ? 200 : 201);
});

/** Settle more invoices from money already received (an advance, or an invoice issued later). */
paymentRoutes.post('/payments/:id/allocate', async (c) => {
  const p = c.get('principal');
  need(p, 'payment:write');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, allocateSchema);
  const view = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [row] = await tx.select().from(schema.payment).where(eq(schema.payment.id, id)).for('update');
    const payment = assertFound(row, 'Payment');
    if (payment.status !== 'RECEIVED') throw new AppError('CONFLICT', 'This payment was reversed');
    if (payment.version !== input.version) throw new AppError('CONFLICT', 'This payment was changed by someone else; reload and try again');
    const left = (paise(payment.amount + payment.tdsAmount) - paise(await allocatedOf(tx, id))) / 100;
    await checkAllocations(tx, payment.customerId, input.allocations, left);
    await tx.insert(schema.paymentAllocation).values(input.allocations.map((a) => ({ tenantId, paymentId: id, invoiceId: a.invoiceId, amount: a.amount, createdBy: p.userId })));
    await tx.update(schema.payment).set({ version: payment.version + 1 }).where(eq(schema.payment.id, id));
    await syncTripsWithInvoices(tx, tenantId, p.userId, input.allocations.map((a) => a.invoiceId), `Paid, receipt ${payment.receiptNo}`);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'payment.allocated', entity: 'payment', entityId: id, after: { allocations: input.allocations } });
    return paymentView(tx, id);
  });
  return c.json(view);
});

/** A bounced cheque or a wrong entry: the payment stays on record, its settlements are undone. */
paymentRoutes.post('/payments/:id/reverse', async (c) => {
  const p = c.get('principal');
  need(p, 'payment:write');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, reversePaymentSchema);
  const view = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [row] = await tx.select().from(schema.payment).where(eq(schema.payment.id, id)).for('update');
    const payment = assertFound(row, 'Payment');
    if (payment.status !== 'RECEIVED') throw new AppError('CONFLICT', 'This payment is already reversed');
    if (payment.version !== input.version) throw new AppError('CONFLICT', 'This payment was changed by someone else; reload and try again');
    const live = await tx.select().from(schema.paymentAllocation).where(and(eq(schema.paymentAllocation.paymentId, id), eq(schema.paymentAllocation.active, true)));
    await tx.update(schema.paymentAllocation).set({ active: false }).where(and(eq(schema.paymentAllocation.paymentId, id), eq(schema.paymentAllocation.active, true)));
    await tx
      .update(schema.payment)
      .set({ status: 'REVERSED', reverseReason: input.reason, reversedBy: p.userId, reversedAt: new Date(), version: payment.version + 1 })
      .where(eq(schema.payment.id, id));
    await syncTripsWithInvoices(tx, tenantId, p.userId, live.map((a) => a.invoiceId), `Receipt ${payment.receiptNo} reversed: ${input.reason}`);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'payment.reversed', entity: 'payment', entityId: id, before: { amount: payment.amount, tdsAmount: payment.tdsAmount }, after: { reason: input.reason } });
    await enqueueEvent(tx, tenantId, 'payment.reversed', { paymentId: id, receiptNo: payment.receiptNo });
    return paymentView(tx, id);
  });
  return c.json(view);
});

paymentRoutes.get('/payments', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:read');
  const customerId = z.uuid().optional().catch(undefined).parse(c.req.query('customerId'));
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const rows = await tx
      .select({ payment: schema.payment, customerName: schema.customer.name })
      .from(schema.payment)
      .innerJoin(schema.customer, and(eq(schema.customer.id, schema.payment.customerId), eq(schema.customer.tenantId, schema.payment.tenantId)))
      .where(customerId ? eq(schema.payment.customerId, customerId) : undefined)
      .orderBy(desc(schema.payment.receivedOn), desc(schema.payment.createdAt))
      .limit(300);
    const ids = rows.map((r) => r.payment.id);
    const sums = ids.length
      ? await tx
          .select({ paymentId: schema.paymentAllocation.paymentId, sum: sql<string>`sum(${schema.paymentAllocation.amount})` })
          .from(schema.paymentAllocation)
          .where(and(inArray(schema.paymentAllocation.paymentId, ids), eq(schema.paymentAllocation.active, true)))
          .groupBy(schema.paymentAllocation.paymentId)
      : [];
    return rows.map(({ payment, customerName }) => {
      const allocated = Number(sums.find((s) => s.paymentId === payment.id)?.sum ?? 0);
      return { ...payment, customerName, allocated, unallocated: payment.status === 'RECEIVED' ? (paise(payment.amount + payment.tdsAmount) - paise(allocated)) / 100 : 0 };
    });
  });
  return c.json({ items });
});

paymentRoutes.get('/payments/:id', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:read');
  const id = idParam(c);
  return c.json(await withScope(c.get('deps').db, scopeOf(p), (tx) => paymentView(tx, id)));
});

// ------------------------------------------------------------------ credit notes
paymentRoutes.post('/invoices/:id/credit-notes', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:issue');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, creditNoteSchema);
  const noteDate = input.noteDate ?? todayIst();
  if (noteDate > todayIst()) throw new AppError('VALIDATION', 'The credit note date cannot be in the future');
  const note = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [row] = await tx.select().from(schema.invoice).where(eq(schema.invoice.id, id)).for('update');
    const invoice = assertFound(row, 'Invoice');
    if (invoice.status !== 'ISSUED') throw new AppError('CONFLICT', 'Credit notes can only be raised against an issued invoice');
    if (noteDate < invoice.invoiceDate) throw new AppError('VALIDATION', 'A credit note cannot be dated before its invoice');
    const [settings] = await tx.select().from(schema.billingSettings);
    // Same tax treatment as the invoice it corrects.
    const totals = computeInvoice([{ tripId: null, kind: 'FREIGHT', description: input.reason, sacCode: '', taxableValue: input.taxableValue }], {
      regime: invoice.gstRegime as GstRegime,
      rate: invoice.gstRate,
      supplierState: invoice.supplierState,
      placeOfSupplyState: invoice.placeOfSupply,
    });
    const balance = (await invoiceBalances(tx, [id])).get(id)!;
    if (paise(totals.total) > paise(balance.balance)) {
      throw new AppError('VALIDATION', `The credit note comes to ₹${totals.total.toFixed(2)} but only ₹${balance.balance.toFixed(2)} is still due on this invoice`);
    }
    const prefix = settings?.invoicePrefix ?? invoice.invoiceNo!.split('/')[0]!;
    const creditNoteNo = await nextDocumentNumber(tx, tenantId, `CN:${prefix}`, `${prefix}C`, noteDate);
    const [cn] = await tx
      .insert(schema.creditNote)
      .values({
        tenantId,
        creditNoteNo,
        invoiceId: id,
        customerId: invoice.customerId,
        noteDate,
        reason: input.reason,
        taxableValue: totals.taxableValue,
        gstRate: invoice.gstRate,
        cgst: totals.cgst,
        sgst: totals.sgst,
        igst: totals.igst,
        taxOnReverseCharge: totals.taxOnReverseCharge,
        roundOff: totals.roundOff,
        total: totals.total,
        createdBy: p.userId,
      })
      .returning();
    await syncTripsWithInvoices(tx, tenantId, p.userId, [id], `Settled with credit note ${creditNoteNo}`);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'credit_note.issued', entity: 'credit_note', entityId: cn!.id, after: { creditNoteNo, invoiceNo: invoice.invoiceNo, total: totals.total, reason: input.reason } });
    await enqueueEvent(tx, tenantId, 'credit_note.issued', { creditNoteId: cn!.id, creditNoteNo, invoiceId: id });
    return cn!;
  });
  return c.json(note, 201);
});

/** A credit note as a document: the note, and the invoice it corrects with the details frozen at issue. */
paymentRoutes.get('/credit-notes/:id', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:read');
  const id = idParam(c);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [row] = await tx.select().from(schema.creditNote).where(eq(schema.creditNote.id, id));
    const note = assertFound(row, 'Credit note');
    const [invoice] = await tx.select().from(schema.invoice).where(eq(schema.invoice.id, note.invoiceId));
    const [line] = await tx.select({ sacCode: schema.invoiceLine.sacCode }).from(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, note.invoiceId)).orderBy(asc(schema.invoiceLine.seq)).limit(1);
    return {
      ...note,
      sacCode: line?.sacCode ?? '996791',
      amountInWords: amountInWords(note.total),
      invoice: {
        id: invoice!.id,
        invoiceNo: invoice!.invoiceNo,
        invoiceDate: invoice!.invoiceDate,
        total: invoice!.total,
        reverseCharge: invoice!.reverseCharge,
        interState: invoice!.interState,
        placeOfSupply: invoice!.placeOfSupply,
        supplier: invoice!.supplier,
        buyer: invoice!.buyer,
      },
    };
  });
  return c.json(result);
});

// ------------------------------------------------------------------ receivables
paymentRoutes.get('/receivables', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:read');
  const asOf = todayIst();
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const customers = await tx.select().from(schema.customer).orderBy(asc(schema.customer.name));
    const invoices = await tx.select().from(schema.invoice).where(eq(schema.invoice.status, 'ISSUED'));
    const balances = await invoiceBalances(tx, invoices.map((i) => i.id));
    const payments = await tx.select().from(schema.payment).where(eq(schema.payment.status, 'RECEIVED'));
    const allocs = payments.length
      ? await tx.select().from(schema.paymentAllocation).where(and(inArray(schema.paymentAllocation.paymentId, payments.map((x) => x.id)), eq(schema.paymentAllocation.active, true)))
      : [];
    return customers
      .map((cu) => {
        const ageing = Object.fromEntries(AGEING_BUCKETS.map((b) => [b, 0])) as Record<(typeof AGEING_BUCKETS)[number], number>;
        let outstanding = 0;
        let openInvoices = 0;
        for (const inv of invoices.filter((i) => i.customerId === cu.id)) {
          const bal = paise(balances.get(inv.id)?.balance ?? 0);
          if (bal <= 0) continue;
          openInvoices += 1;
          outstanding += bal;
          ageing[ageingBucket(inv.dueDate, asOf)] += bal;
        }
        const onAccount = payments
          .filter((x) => x.customerId === cu.id)
          .reduce((s, x) => s + paise(x.amount + x.tdsAmount) - allocs.filter((a) => a.paymentId === x.id).reduce((t, a) => t + paise(a.amount), 0), 0);
        return {
          customerId: cu.id,
          name: cu.name,
          creditLimit: cu.creditLimit,
          paymentTermsDays: cu.paymentTermsDays,
          openInvoices,
          outstanding: outstanding / 100,
          overdue: (outstanding - ageing.current) / 100,
          ageing: Object.fromEntries(Object.entries(ageing).map(([k, v]) => [k, v / 100])),
          onAccount: onAccount / 100,
          overLimit: cu.creditLimit != null && outstanding / 100 > cu.creditLimit,
        };
      })
      .filter((r) => r.outstanding > 0 || r.onAccount > 0);
  });
  return c.json({ asOf, items });
});

/** Customer statement: every invoice, payment, TDS, credit note and reversal with a running balance. */
paymentRoutes.get('/customers/:id/statement', async (c) => {
  const p = c.get('principal');
  need(p, 'invoice:read');
  const id = idParam(c);
  const q = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() }).safeParse({ from: c.req.query('from'), to: c.req.query('to') });
  if (!q.success) throw new AppError('VALIDATION', 'from and to must be dates');
  const to = q.data.to ?? todayIst();
  const from = q.data.from ?? `${Number(to.slice(0, 4)) - (Number(to.slice(5, 7)) >= 4 ? 0 : 1)}-04-01`;
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [cu] = await tx.select().from(schema.customer).where(eq(schema.customer.id, id));
    const customer = assertFound(cu, 'Customer');
    const invoices = await tx.select().from(schema.invoice).where(and(eq(schema.invoice.customerId, id), eq(schema.invoice.status, 'ISSUED')));
    const payments = await tx.select().from(schema.payment).where(eq(schema.payment.customerId, id));
    const notes = await tx.select().from(schema.creditNote).where(eq(schema.creditNote.customerId, id));
    type Entry = { date: string; kind: string; reference: string; detail: string; debit: number; credit: number };
    const entries: Entry[] = [];
    for (const i of invoices) entries.push({ date: i.invoiceDate, kind: 'INVOICE', reference: i.invoiceNo!, detail: `Due ${i.dueDate}`, debit: i.total, credit: 0 });
    for (const x of payments) {
      if (x.amount > 0) entries.push({ date: x.receivedOn, kind: 'PAYMENT', reference: x.receiptNo, detail: [x.mode, x.reference].filter(Boolean).join(' '), debit: 0, credit: x.amount });
      if (x.tdsAmount > 0) entries.push({ date: x.receivedOn, kind: 'TDS', reference: x.receiptNo, detail: 'Tax deducted at source', debit: 0, credit: x.tdsAmount });
      if (x.status === 'REVERSED') {
        const on = new Date(x.reversedAt!.getTime() + 330 * 60_000).toISOString().slice(0, 10);
        entries.push({ date: on, kind: 'REVERSAL', reference: x.receiptNo, detail: x.reverseReason ?? '', debit: x.amount + x.tdsAmount, credit: 0 });
      }
    }
    for (const n of notes) entries.push({ date: n.noteDate, kind: 'CREDIT_NOTE', reference: n.creditNoteNo, detail: n.reason, debit: 0, credit: n.total });
    const order = ['INVOICE', 'PAYMENT', 'TDS', 'CREDIT_NOTE', 'REVERSAL'];
    entries.sort((a, b) => a.date.localeCompare(b.date) || order.indexOf(a.kind) - order.indexOf(b.kind) || a.reference.localeCompare(b.reference));
    let running = 0;
    let opening = 0;
    const lines: Array<Entry & { balance: number }> = [];
    for (const e of entries) {
      running += paise(e.debit) - paise(e.credit);
      if (e.date < from) opening = running;
      else if (e.date <= to) lines.push({ ...e, balance: running / 100 });
    }
    const closing = lines.length ? lines[lines.length - 1]!.balance : opening / 100;
    return { customer: { id: customer.id, name: customer.name, gstin: customer.gstin, billingAddress: customer.billingAddress, creditLimit: customer.creditLimit }, from, to, opening: opening / 100, closing, lines, openInvoices: await openInvoices(tx, id) };
  });
  return c.json(result);
});

/** Used by the invoice screens. */
export async function invoiceMoney(tx: Tx, invoiceId: string) {
  const allocations = await tx
    .select({ id: schema.paymentAllocation.id, paymentId: schema.payment.id, receiptNo: schema.payment.receiptNo, receivedOn: schema.payment.receivedOn, mode: schema.payment.mode, amount: schema.paymentAllocation.amount })
    .from(schema.paymentAllocation)
    .innerJoin(schema.payment, and(eq(schema.payment.id, schema.paymentAllocation.paymentId), eq(schema.payment.tenantId, schema.paymentAllocation.tenantId)))
    .where(and(eq(schema.paymentAllocation.invoiceId, invoiceId), eq(schema.paymentAllocation.active, true)))
    .orderBy(asc(schema.payment.receivedOn));
  const creditNotes = await tx.select().from(schema.creditNote).where(eq(schema.creditNote.invoiceId, invoiceId)).orderBy(asc(schema.creditNote.noteDate));
  return { allocations, creditNotes };
}

