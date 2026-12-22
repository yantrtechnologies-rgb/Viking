import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TALLY_KINDS, type TallyKind, type TallySettings } from '@viking/domain';
import { api } from '../lib/api';
import { formatDate, formatDateTime, formatMoney } from '../lib/format';
import { useSave } from '../lib/form';
import { Button, ErrorNote, Field, Input, Loading, PageHeader, Sheet, Table, Td } from '../components/ui';

const KIND_LABEL: Record<TallyKind, string> = {
  INVOICE: 'Sales invoices',
  CREDIT_NOTE: 'Credit notes',
  RECEIPT: 'Customer receipts',
  ADVANCE: 'Advances to fleet owners',
  SETTLEMENT: 'Fleet-owner settlements',
  PAYOUT: 'Settlement payouts',
};
const LEDGER_FIELDS: Array<[keyof TallySettings, string]> = [
  ['customerGroup', 'Group for customers'],
  ['ownerGroup', 'Group for fleet owners'],
  ['freightIncomeLedger', 'Freight income'],
  ['cgstLedger', 'Output CGST'],
  ['sgstLedger', 'Output SGST'],
  ['igstLedger', 'Output IGST'],
  ['roundOffLedger', 'Round off'],
  ['bankLedger', 'Bank'],
  ['cashLedger', 'Cash'],
  ['tdsReceivableLedger', 'TDS deducted by customers'],
  ['lorryHireLedger', 'Lorry hire (fleet-owner earnings)'],
  ['recoveriesLedger', 'Fuel and expenses recovered from owners'],
  ['tdsPayableLedger', 'TDS deducted from owners'],
];
const VOUCHER_FIELDS: Array<[keyof TallySettings, string]> = [
  ['salesVoucherType', 'Sales'],
  ['creditNoteVoucherType', 'Credit note'],
  ['receiptVoucherType', 'Receipt'],
  ['paymentVoucherType', 'Payment'],
  ['journalVoucherType', 'Journal'],
];
const localToday = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};

interface ExportRow {
  id: string;
  periodFrom: string;
  periodTo: string;
  counts: Partial<Record<TallyKind, number>>;
  createdAt: string;
  createdBy: string | null;
}

async function download(id: string) {
  const { files } = await api<{ files: Array<{ name: string; content: string }> }>(`/v1/tally/exports/${id}/files`);
  for (const f of files) {
    const url = URL.createObjectURL(new Blob([f.content], { type: 'application/xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

const countText = (c: ExportRow['counts']) =>
  TALLY_KINDS.filter((k) => c[k])
    .map((k) => `${c[k]} ${KIND_LABEL[k].toLowerCase()}`)
    .join(', ');

export function Tally() {
  const settings = useQuery({ queryKey: ['tally-settings'], queryFn: () => api<{ settings: TallySettings; version: number; saved: boolean }>('/v1/tally/settings') });
  const exports = useQuery({ queryKey: ['tally-exports'], queryFn: () => api<{ items: ExportRow[]; attention: Array<{ kind: TallyKind; number: string; change: string; reason: string | null }> }>('/v1/tally/exports') });
  const [editing, setEditing] = useState(false);
  if (settings.isLoading) return <Loading />;
  if (settings.error || !settings.data) return <ErrorNote error={settings.error} />;
  const s = settings.data;
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Tally"
        description="Send invoices, receipts and fleet-owner payments to Tally. Viking prepares the files in Tally’s own import format; import them on the computer where Tally runs."
        actions={s.saved ? <Button variant="secondary" onClick={() => setEditing(true)}>Ledger names</Button> : null}
      />
      {!s.saved ? (
        <section className="flex max-w-[720px] flex-col gap-3 rounded-md border border-marigold/60 bg-marigold/10 p-5">
          <h2 className="text-[18px] font-semibold">First, match Viking to your Tally ledgers</h2>
          <p className="text-[15px]">Vouchers post to ledgers by name, so the names must match the ledgers in your Tally company exactly. Check them once with your accountant.</p>
          <Button className="self-start" onClick={() => setEditing(true)}>Check ledger names</Button>
        </section>
      ) : (
        <ExportPanel />
      )}

      {exports.data?.attention.length ? (
        <section className="flex flex-col gap-2 rounded-md border border-[#a3341f]/40 bg-[#a3341f]/5 p-4">
          <h2 className="text-[17px] font-semibold">Changed after they were sent to Tally</h2>
          <p className="text-[15px]">Cancel or reverse these in Tally by hand.</p>
          <ul className="flex flex-col gap-1 text-[15px]">
            {exports.data.attention.map((a) => (
              <li key={`${a.kind}-${a.number}`}><span className="font-medium tabular-nums">{a.number}</span>: {a.change}{a.reason ? ` (${a.reason})` : ''}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[20px] font-semibold">Exports</h2>
        {exports.isLoading ? <Loading /> : !exports.data?.items.length ? (
          <p className="text-[15px] text-muted">Nothing exported yet.</p>
        ) : (
          <Table head={['Made', 'Period', 'Contains', 'By', '']}>
            {exports.data.items.map((e) => (
              <tr key={e.id}>
                <Td className="tabular-nums">{formatDateTime(e.createdAt)}</Td>
                <Td className="tabular-nums">{formatDate(e.periodFrom)} to {formatDate(e.periodTo)}</Td>
                <Td>{countText(e.counts)}</Td>
                <Td>{e.createdBy ?? ''}</Td>
                <Td className="text-right"><Button variant="secondary" onClick={() => download(e.id)}><Download className="size-4" aria-hidden /> Files</Button></Td>
              </tr>
            ))}
          </Table>
        )}
      </section>

      <section className="flex max-w-[720px] flex-col gap-2 text-[15px]">
        <h2 className="text-[20px] font-semibold">Importing into Tally</h2>
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          <li>Download the files: one for ledgers, one for vouchers.</li>
          <li>Open your company in Tally and take a backup.</li>
          <li>Gateway of Tally, Import, Masters: choose the ledgers file. New customers and fleet owners are created; existing ones are left as they are.</li>
          <li>Gateway of Tally, Import, Transactions: choose the vouchers file.</li>
          <li>Check the import summary in Tally. If a ledger is missing, create it with the name shown in Viking’s ledger names, then import the vouchers again.</li>
        </ol>
      </section>
      {editing ? <SettingsSheet current={s} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}

function ExportPanel() {
  const today = localToday();
  const [f, setF] = useState({ from: `${today.slice(0, 8)}01`, to: today, kinds: [...TALLY_KINDS] as TallyKind[], includeExported: false });
  const preview = useQuery({
    queryKey: ['tally-preview', f],
    queryFn: () => api<{ counts: Partial<Record<TallyKind, number>>; ledgers: number; vouchers: Array<{ kind: TallyKind; number: string; date: string; party?: string; amount: number }> }>('/v1/tally/preview', { method: 'POST', body: f }),
    enabled: f.kinds.length > 0 && f.from <= f.to,
  });
  const [made, setMade] = useState<string | null>(null);
  const exportNow = useSave<object, ExportRow>('POST', '/v1/tally/exports', [['tally-exports'], ['tally-preview']], (e) => {
    setMade(e.id);
    void download(e.id);
  });
  useEffect(() => setMade(null), [f]);
  const toggle = (k: TallyKind) => setF({ ...f, kinds: f.kinds.includes(k) ? f.kinds.filter((x) => x !== k) : [...f.kinds, k] });
  const n = preview.data?.vouchers.length ?? 0;
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-[20px] font-semibold">New export</h2>
      <div className="flex flex-wrap items-end gap-4">
        <Field label="From">{(id) => <Input id={id} type="date" value={f.from} max={f.to} onChange={(e) => setF({ ...f, from: e.target.value })} />}</Field>
        <Field label="To">{(id) => <Input id={id} type="date" value={f.to} min={f.from} max={today} onChange={(e) => setF({ ...f, to: e.target.value })} />}</Field>
      </div>
      <fieldset className="grid max-w-[720px] grid-cols-2 gap-x-6 gap-y-2 text-[15px]">
        <legend className="mb-1 font-medium">Include</legend>
        {TALLY_KINDS.map((k) => (
          <label key={k} className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-route" checked={f.kinds.includes(k)} onChange={() => toggle(k)} />
            {KIND_LABEL[k]}
          </label>
        ))}
      </fieldset>
      <label className="flex items-center gap-2 text-[15px]">
        <input type="checkbox" className="size-4 accent-route" checked={f.includeExported} onChange={(e) => setF({ ...f, includeExported: e.target.checked })} />
        Also include items already sent to Tally (only if an earlier import failed)
      </label>
      {preview.isLoading ? <Loading /> : preview.error ? <ErrorNote error={preview.error} /> : !n ? (
        <p className="text-[15px] text-muted">{f.includeExported ? 'Nothing in this period.' : 'Nothing new in this period; everything has been sent already.'}</p>
      ) : (
        <>
          <p className="text-[15px]">{n} {n === 1 ? 'voucher' : 'vouchers'}: {countText(preview.data!.counts)}, for {preview.data!.ledgers} {preview.data!.ledgers === 1 ? 'party' : 'parties'}.</p>
          <div className="max-h-[320px] overflow-auto">
            <Table head={['Date', 'Number', 'Type', 'Party', 'Amount']}>
              {preview.data!.vouchers.map((v) => (
                <tr key={`${v.kind}-${v.number}`}>
                  <Td className="tabular-nums">{formatDate(v.date)}</Td>
                  <Td className="tabular-nums">{v.number}</Td>
                  <Td>{KIND_LABEL[v.kind]}</Td>
                  <Td>{v.party}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(v.amount)}</Td>
                </tr>
              ))}
            </Table>
          </div>
          <div className="flex items-center gap-3">
            <Button busy={exportNow.isPending} onClick={() => exportNow.mutate(f)}><Download className="size-4" aria-hidden /> Export and download</Button>
            {made ? <span className="text-[15px] text-route">Exported. The files are downloading; it is also listed below.</span> : null}
          </div>
          <p className="text-[14px] text-muted">Once exported, these are marked as sent and left out of the next export.</p>
        </>
      )}
      <ErrorNote error={exportNow.error} />
    </section>
  );
}

function SettingsSheet({ current, onClose }: { current: { settings: TallySettings; version: number }; onClose: () => void }) {
  const [f, setF] = useState<TallySettings>(current.settings);
  const save = useSave<object>('PUT', '/v1/tally/settings', [['tally-settings'], ['tally-preview']], onClose);
  const e = save.errors;
  const input = (k: keyof TallySettings, label: string) => (
    <Field key={k} label={label} error={e[k]}>{(id) => <Input id={id} value={String(f[k] ?? '')} onChange={(x) => setF({ ...f, [k]: x.target.value })} />}</Field>
  );
  return (
    <Sheet
      open
      title="Tally ledger names"
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.isPending} onClick={() => save.mutate({ ...f, version: current.version })}>Save names</Button></>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-[15px]">Type each name exactly as it appears in Tally, including capitals and spaces.</p>
        {input('companyName', 'Company name in Tally')}
        <h3 className="text-[16px] font-semibold">Ledgers and groups</h3>
        {LEDGER_FIELDS.map(([k, l]) => input(k, l))}
        <h3 className="text-[16px] font-semibold">Voucher types</h3>
        <div className="grid grid-cols-2 gap-3">{VOUCHER_FIELDS.map(([k, l]) => input(k, l))}</div>
        {save.error && !Object.keys(e).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}
