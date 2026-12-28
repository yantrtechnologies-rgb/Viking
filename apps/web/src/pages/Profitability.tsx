import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '../lib/session';
import { REPORT_GROUPS, type ProfitRow, type ReportGroup } from '@viking/domain';
import { api } from '../lib/api';
import { formatDate, formatMoney } from '../lib/format';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Table, Td } from '../components/ui';

type Row = ProfitRow & { endedOn?: string; customer?: string | null; registrationNo?: string | null; lane?: string; gpsKm?: number | null; revenuePerGpsKm?: number | null };
interface Report {
  from: string;
  to: string;
  groupBy: ReportGroup;
  rows: Row[];
  total: ProfitRow;
  monthlyHireLeftOut: number;
}

const GROUP_LABEL: Record<ReportGroup, string> = { trip: 'Trips', vehicle: 'Trucks', customer: 'Customers', lane: 'Lanes', owner: 'Fleet owners' };

const localDate = (d: Date) => {
  const x = new Date(d);
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 10);
};

/** Ready-made periods: this month, last month, this financial year (April to March). */
export function presetPeriods() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const fyStart = m >= 3 ? y : y - 1;
  return [
    { key: 'month', label: 'This month', from: localDate(new Date(y, m, 1)), to: localDate(now) },
    { key: 'last', label: 'Last month', from: localDate(new Date(y, m - 1, 1)), to: localDate(new Date(y, m, 0)) },
    { key: 'fy', label: 'This financial year', from: localDate(new Date(fyStart, 3, 1)), to: localDate(now) },
  ];
}

export function PeriodPicker({ value, onChange }: { value: { from: string; to: string }; onChange: (p: { from: string; to: string }) => void }) {
  const presets = presetPeriods();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex gap-2" role="group" aria-label="Period">
        {presets.map((p) => (
          <Button key={p.key} variant={value.from === p.from && value.to === p.to ? 'primary' : 'secondary'} onClick={() => onChange({ from: p.from, to: p.to })}>{p.label}</Button>
        ))}
      </div>
      <Field label="From">{(id) => <Input id={id} type="date" value={value.from} max={value.to} onChange={(e) => onChange({ ...value, from: e.target.value })} />}</Field>
      <Field label="To">{(id) => <Input id={id} type="date" value={value.to} min={value.from} max={localDate(new Date())} onChange={(e) => onChange({ ...value, to: e.target.value })} />}</Field>
    </div>
  );
}

function downloadCsv(r: Report) {
  const head = ['Name', 'Trips', 'Revenue', 'Fuel', 'Expenses', 'Owner hire', 'Recovered from owners', 'Contribution', 'Margin %'];
  const line = (x: ProfitRow) => [x.label, x.trips, x.revenue, x.fuel, x.expenses, x.ownerHire, x.recoveries, x.contribution, x.margin ?? ''];
  const csv = [head, ...r.rows.map(line), line(r.total)].map((cols) => cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `profitability-${r.groupBy}-${r.from}-${r.to}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const money = (x: number) => (x ? formatMoney(x) : '–');
const marginClass = (m: number | null) => (m === null ? 'text-muted' : m < 0 ? 'text-[#a3341f]' : m < 10 ? 'text-[#8a5a00]' : '');

export function Profitability() {
  const { has } = useSession();
  const [period, setPeriod] = useState(() => {
    const p = presetPeriods()[0]!;
    return { from: p.from, to: p.to };
  });
  const [by, setBy] = useState<ReportGroup>('trip');
  const q = useQuery({ queryKey: ['profitability', period, by], queryFn: () => api<Report>(`/v1/reports/profitability?from=${period.from}&to=${period.to}&groupBy=${by}`) });
  const r = q.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Profitability"
        description="What delivered trips earned less what they cost directly: fuel, trip expenses and fleet-owner hire, after what is recovered from owners. Drivers’ wages, EMIs, insurance and office costs are not in Viking, so this is contribution, not net profit."
        actions={r?.rows.length ? <Button variant="secondary" onClick={() => downloadCsv(r)}><Download className="size-4" aria-hidden /> Download CSV</Button> : null}
      />
      <PeriodPicker value={period} onChange={setPeriod} />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Group by">
        {REPORT_GROUPS.filter((g) => g !== 'owner' || has('OWNER_CONTRIBUTION')).map((g) => (
          <Button key={g} variant={by === g ? 'primary' : 'secondary'} onClick={() => setBy(g)}>{GROUP_LABEL[g]}</Button>
        ))}
      </div>
      {q.isLoading ? <Loading /> : q.error ? <ErrorNote error={q.error} /> : !r?.rows.length ? (
        <Empty title="No delivered trips in this period">Trips count here once their delivery is verified.</Empty>
      ) : (
        <>
          <p className="text-[15px]">
            <span className="text-[24px] font-semibold tabular-nums">₹{formatMoney(r.total.contribution)}</span>
            <span className="ml-2 text-muted">contribution on ₹{formatMoney(r.total.revenue)} revenue from {r.total.trips} {r.total.trips === 1 ? 'trip' : 'trips'}</span>
            {r.total.margin !== null ? <span className={`ml-3 font-medium tabular-nums ${marginClass(r.total.margin)}`}>{r.total.margin}% margin</span> : null}
          </p>
          <Table head={[GROUP_LABEL[by].replace(/s$/, ''), ...(by === 'trip' ? ['GPS km', 'Revenue per GPS km'] : ['Trips']), 'Revenue', 'Fuel', 'Expenses', 'Owner hire', 'Recovered', 'Contribution', 'Margin']}>
            {r.rows.map((x) => (
              <tr key={x.key}>
                <Td>
                  {by === 'trip' ? (
                    <>
                      <Link to={`/trips/${x.key}`} className="font-medium tabular-nums text-route hover:underline">{x.label}</Link>
                      <span className="block text-[13px] text-muted">{[x.endedOn ? formatDate(x.endedOn) : null, x.customer, x.lane, x.registrationNo].filter(Boolean).join(', ')}</span>
                    </>
                  ) : by === 'vehicle' && x.key !== 'none' ? (
                    <Link to={`/vehicles/${x.key}`} className="font-medium text-route hover:underline">{x.label}</Link>
                  ) : by === 'customer' && x.key !== 'none' ? (
                    <Link to={`/receivables/${x.key}`} className="font-medium text-route hover:underline">{x.label}</Link>
                  ) : (
                    <span className="font-medium">{x.label}</span>
                  )}
                  {x.missingFreight ? <span className="block text-[13px] text-[#8a5a00]">Freight not recorded</span> : null}
                </Td>
                {by === 'trip' ? (
                  <>
                    <Td className="text-right tabular-nums">{x.gpsKm == null ? <span className="text-muted">No GPS</span> : x.gpsKm}</Td>
                    <Td className="text-right tabular-nums">{x.revenuePerGpsKm == null ? '–' : money(x.revenuePerGpsKm)}</Td>
                  </>
                ) : (
                  <Td className="text-right tabular-nums">{x.trips}</Td>
                )}
                <Td className="text-right tabular-nums">{money(x.revenue)}</Td>
                <Td className="text-right tabular-nums">{money(x.fuel)}</Td>
                <Td className="text-right tabular-nums">{money(x.expenses)}</Td>
                <Td className="text-right tabular-nums">{money(x.ownerHire)}{x.estimated ? <span className="text-muted">*</span> : null}</Td>
                <Td className="text-right tabular-nums">{money(x.recoveries)}</Td>
                <Td className={`text-right font-medium tabular-nums ${x.contribution < 0 ? 'text-[#a3341f]' : ''}`}>{formatMoney(x.contribution)}</Td>
                <Td className={`text-right tabular-nums ${marginClass(x.margin)}`}>{x.margin === null ? '–' : `${x.margin}%`}</Td>
              </tr>
            ))}
            <tr className="border-t-2 border-ink font-semibold">
              <Td>Total</Td>
              {by === 'trip' ? (
                <>
                  <Td />
                  <Td />
                </>
              ) : (
                <Td className="text-right tabular-nums">{r.total.trips}</Td>
              )}
              <Td className="text-right tabular-nums">{money(r.total.revenue)}</Td>
              <Td className="text-right tabular-nums">{money(r.total.fuel)}</Td>
              <Td className="text-right tabular-nums">{money(r.total.expenses)}</Td>
              <Td className="text-right tabular-nums">{money(r.total.ownerHire)}</Td>
              <Td className="text-right tabular-nums">{money(r.total.recoveries)}</Td>
              <Td className="text-right tabular-nums">{formatMoney(r.total.contribution)}</Td>
              <Td className="text-right tabular-nums">{r.total.margin === null ? '–' : `${r.total.margin}%`}</Td>
            </tr>
          </Table>
          <div className="flex flex-col gap-1 text-[14px] text-muted">
            {r.total.estimated ? <p>* Owner hire is estimated from the lease terms for trips not yet settled.</p> : null}
            {r.monthlyHireLeftOut ? <p>Monthly hire of ₹{formatMoney(r.monthlyHireLeftOut)} for leased trucks belongs to the trucks, not to trips; see the Trucks or Fleet owners view.</p> : null}
            {r.total.missingFreight ? <p>{r.total.missingFreight} {r.total.missingFreight === 1 ? 'trip has' : 'trips have'} no freight recorded, so {r.total.missingFreight === 1 ? 'it shows' : 'they show'} only costs.</p> : null}
            <p>Revenue includes charges billed on to customers. Figures are before GST.</p>
          </div>
        </>
      )}
    </div>
  );
}
