import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { LeakageKind, LeakagePipeline, LeakageStatus } from '@viking/domain';
import { api } from '../lib/api';
import { clean, useFormState, useSave } from '../lib/form';
import { formatDate, formatNumber, formatRupees } from '../lib/format';
import { useSession } from '../lib/session';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Sheet, Table, Td } from '../components/ui';

interface Finding {
  id: string;
  kind: LeakageKind;
  tripId: string | null;
  tripNo: string | null;
  customerName: string | null;
  amount: number;
  detail: string;
  detectedOn: string;
  status: LeakageStatus;
  validationNote: string | null;
  recoveredAmount: number | null;
  recoveryNote: string | null;
  dismissReason: string | null;
  autoResolved: boolean;
}
interface Data {
  pipeline: LeakagePipeline;
  items: Finding[];
}

const KIND_LABEL: Record<LeakageKind, string> = {
  UNBILLED_TRIP: 'Delivered, not invoiced',
  CLOSED_WITHOUT_INVOICE: 'Closed without an invoice',
  NO_FREIGHT: 'No freight amount',
  CHARGE_NOT_BILLED: 'Charge left off the invoice',
  DETENTION_NOT_BILLED: 'Detention not billed',
};
const TABS: ReadonlyArray<readonly [LeakageStatus, string]> = [
  ['IDENTIFIED', 'Found'],
  ['VALIDATED', 'Confirmed'],
  ['RECOVERED', 'Recovered'],
  ['DISMISSED', 'Dismissed'],
];
const cases = (n: number) => `${formatNumber(n)} ${n === 1 ? 'case' : 'cases'}`;
const KEYS = [['leakage'], ['inbox']];
type Doing = { finding: Finding; what: 'validate' | 'recover' | 'dismiss' };

export function RevenueProtection() {
  const { can } = useSession();
  const editable = can('leakage:write');
  const qc = useQueryClient();
  const [view, setView] = useState<LeakageStatus>('IDENTIFIED');
  const [doing, setDoing] = useState<Doing | null>(null);
  const q = useQuery({ queryKey: ['leakage'], queryFn: () => api<Data>('/v1/leakage') });
  const scan = useMutation({
    mutationFn: () => api<{ found: number; resolved: number; open: number }>('/v1/leakage/scan', { method: 'POST' }),
    onSuccess: () => Promise.all(KEYS.map((k) => qc.invalidateQueries({ queryKey: k }))),
  });
  // Check once when the page opens, so the list is never a day old.
  const checked = useRef(false);
  useEffect(() => {
    if (editable && !checked.current) {
      checked.current = true;
      scan.mutate();
    }
  }, [editable]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = q.data?.pipeline;
  const rows = (q.data?.items ?? []).filter((f) => f.status === view);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Revenue protection"
        description="Money you have earned but not billed: delivered trips left off an invoice, and charges or detention missed on an invoice. Confirm each case, then bill it or dismiss it with a reason."
        actions={
          editable ? (
            <Button variant="secondary" busy={scan.isPending} onClick={() => scan.mutate()}>
              Check now
            </Button>
          ) : undefined
        }
      />
      {scan.data && !scan.isPending ? (
        <p role="status" className="text-[14px] text-muted">
          Checked just now: {scan.data.found ? `${cases(scan.data.found)} newly found` : 'nothing new'}
          {scan.data.resolved ? `, ${cases(scan.data.resolved)} closed because the cause was put right` : ''}.
        </p>
      ) : null}
      <ErrorNote error={scan.error} />
      {p ? (
        <dl className="grid grid-cols-2 gap-y-4 border-y border-rule py-5 sm:grid-cols-4">
          {(
            [
              ['Found, to check', p.identified, p.identified.count ? 'text-signal' : ''],
              ['Confirmed, to bill', p.validated, ''],
              ['Recovered', p.recovered, ''],
              ['Dismissed', p.dismissed, 'text-muted'],
            ] as const
          ).map(([k, v, cls]) => (
            <div key={k} className="pr-4">
              <dt className="text-[13px] text-muted">{k}</dt>
              <dd className={`text-[22px] font-semibold tabular-nums ${cls}`}>{formatRupees(v.amount)}</dd>
              <dd className="text-[13px] text-muted">{cases(v.count)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div role="tablist" aria-label="What to show" className="flex w-fit flex-wrap border border-rule">
        {TABS.map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'bg-ink px-3 py-1.5 text-[14px] font-medium text-white' : 'px-3 py-1.5 text-[14px]'} onClick={() => setView(v)}>
            {label}
          </button>
        ))}
      </div>
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : !rows.length ? (
        view === 'IDENTIFIED' ? (
          <Empty title="Nothing unbilled was found">Delivered trips are checked every morning, and whenever this page is opened. A trip shows here if it is still not invoiced a week after its proof of delivery was verified.</Empty>
        ) : view === 'VALIDATED' ? (
          <Empty title="Nothing is waiting to be billed">Cases you confirm wait here until you record how the money was recovered.</Empty>
        ) : view === 'RECOVERED' ? (
          <Empty title="Nothing recovered yet">Recovered cases are kept here with the amount and how it was billed.</Empty>
        ) : (
          <Empty title="Nothing dismissed">Cases that turned out not to be a loss are kept here with the reason.</Empty>
        )
      ) : (
        <Table head={['What', 'Trip', 'Customer', 'Amount', view === 'IDENTIFIED' || view === 'VALIDATED' ? 'Found on' : 'How it ended', ...(editable && (view === 'IDENTIFIED' || view === 'VALIDATED') ? [''] : [])]}>
          {rows.map((f) => (
            <tr key={f.id}>
              <Td>
                <div className="flex max-w-[44ch] flex-col">
                  <span className="font-medium">{KIND_LABEL[f.kind]}</span>
                  <span className="text-[14px] text-muted">{f.detail}</span>
                  {f.status === 'VALIDATED' && f.validationNote ? <span className="text-[13px] text-muted">Confirmed: {f.validationNote}</span> : null}
                </div>
              </Td>
              <Td className="whitespace-nowrap">
                {f.tripId && f.tripNo ? (
                  <Link className="underline" to={`/trips/${f.tripId}`}>
                    {f.tripNo}
                  </Link>
                ) : null}
              </Td>
              <Td>{f.customerName}</Td>
              <Td className="tabular-nums">
                {f.status === 'RECOVERED' ? (
                  <div className="flex flex-col">
                    <span>{formatRupees(f.recoveredAmount)}</span>
                    {f.recoveredAmount !== f.amount ? <span className="text-[13px] text-muted">of {formatRupees(f.amount)} found</span> : null}
                  </div>
                ) : f.amount ? (
                  formatRupees(f.amount)
                ) : (
                  <span className="text-muted">Not known yet</span>
                )}
              </Td>
              <Td>
                {f.status === 'RECOVERED' || f.status === 'DISMISSED' ? (
                  <div className="flex max-w-[36ch] flex-col text-[14px]">
                    <span>{f.status === 'RECOVERED' ? f.recoveryNote : f.dismissReason}</span>
                    {f.autoResolved ? <span className="text-[13px] text-muted">Closed by the daily check</span> : null}
                  </div>
                ) : (
                  <span className="whitespace-nowrap">{formatDate(f.detectedOn)}</span>
                )}
              </Td>
              {editable && (view === 'IDENTIFIED' || view === 'VALIDATED') ? (
                <Td>
                  <div className="flex gap-2">
                    {f.status === 'IDENTIFIED' ? (
                      <Button variant="secondary" onClick={() => setDoing({ finding: f, what: 'validate' })} aria-label={`Confirm: ${KIND_LABEL[f.kind]}, trip ${f.tripNo ?? ''}`}>
                        Confirm
                      </Button>
                    ) : (
                      <Button variant="secondary" onClick={() => setDoing({ finding: f, what: 'recover' })} aria-label={`Mark recovered: ${KIND_LABEL[f.kind]}, trip ${f.tripNo ?? ''}`}>
                        Mark recovered
                      </Button>
                    )}
                    <Button variant="ghost" onClick={() => setDoing({ finding: f, what: 'dismiss' })} aria-label={`Dismiss: ${KIND_LABEL[f.kind]}, trip ${f.tripNo ?? ''}`}>
                      Dismiss
                    </Button>
                  </div>
                </Td>
              ) : null}
            </tr>
          ))}
        </Table>
      )}
      {doing ? <Act {...doing} onClose={() => setDoing(null)} /> : null}
    </div>
  );
}

const COPY = {
  validate: { title: 'Confirm this is real', save: 'Confirm', path: 'validate' },
  recover: { title: 'Mark as recovered', save: 'Mark recovered', path: 'recover' },
  dismiss: { title: 'Dismiss this case', save: 'Dismiss', path: 'dismiss' },
} as const;

function Act({ finding, what, onClose }: Doing & { onClose: () => void }) {
  const copy = COPY[what];
  const f = useFormState({ amount: finding.amount ? String(finding.amount) : '', text: '' });
  const save = useSave<object>('POST', `/v1/leakage/${finding.id}/${copy.path}`, KEYS, onClose);
  const submit = () =>
    save.mutate(what === 'validate' ? clean({ note: f.values.text }) : what === 'recover' ? { amount: Number(f.values.amount || 0), note: f.values.text } : { reason: f.values.text });
  return (
    <Sheet
      open
      title={copy.title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} variant={what === 'dismiss' ? 'danger' : 'primary'} onClick={submit}>
            {copy.save}
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-[15px]">
          {KIND_LABEL[finding.kind]}
          {finding.tripNo ? `, trip ${finding.tripNo}` : ''}
          {finding.amount ? `, ${formatRupees(finding.amount)}` : ''}. {finding.detail}
        </p>
        {what === 'recover' ? (
          <Field label="Amount recovered (₹)" hint="What was actually billed or agreed. It can be less than what was found." error={save.errors['amount']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} step="0.01" {...f.bind('amount')} required />}
          </Field>
        ) : null}
        <Field
          label={what === 'validate' ? 'Note (optional)' : what === 'recover' ? 'How was it recovered?' : 'Why is this not a loss?'}
          hint={what === 'validate' ? 'What you checked. Next, bill it and mark it recovered.' : what === 'recover' ? 'For example, the invoice or debit note number.' : 'A dismissed case is kept with this reason and is not raised again.'}
          error={save.errors[what === 'dismiss' ? 'reason' : 'note']}
        >
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('text')} required={what !== 'validate'} />}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}
