import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { DEFAULT_ROI_RATES, ROI_CASES, computeRoi, roiInputsSchema, type RoiCase, type RoiInputs } from '@viking/domain';
import { api } from '../lib/api';
import { formatMoney } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import { Button, ErrorNote, Field, Input, Loading, PageHeader, Table, Td } from '../components/ui';

interface Actuals {
  from: string;
  to: string;
  fleetSize: number;
  monthlyFuelSpend: number;
  monthlyClaims: number;
  monthlyCargoLoss: number;
  monthlyFreight: number;
  verifiedSavingsPerMonth: number;
  pendingSavingsPerMonth: number;
  baseline: { versionNo: number; kmPerLitre: number } | null;
}
interface Scenario { id: string; name: string; inputs: RoiInputs; version: number; updatedAt: string }

const CASE_LABEL: Record<RoiCase, string> = { low: 'Cautious', base: 'Expected', high: 'Strong' };
const MONEY_FIELDS: Array<[keyof RoiInputs, string, string?]> = [
  ['oneTimeCost', 'One-time cost (₹)', 'Trackers, fitting and training'],
  ['monthlyCostPerTruck', 'Monthly cost per truck (₹)', 'Viking, GPS and SIM per truck'],
  ['monthlyFixedCost', 'Other monthly cost (₹)'],
  ['monthlyFuelSpend', 'Fuel spend a month (₹)'],
  ['monthlyClaims', 'Trip expense claims a month (₹)'],
  ['monthlyCargoLoss', 'Goods lost or damaged a month (₹)'],
  ['monthlyFreight', 'Freight billed a month (₹)'],
];
const RATE_FIELDS: Array<[keyof RoiInputs['rates']['base'], string]> = [
  ['fuelPct', 'Fuel saved'],
  ['claimsPct', 'Claims stopped'],
  ['cargoLossPct', 'Goods losses avoided'],
  ['billingPct', 'Freight no longer missed in billing'],
];

const blank = (): RoiInputs => roiInputsSchema.parse({ fleetSize: 1 });

export function Roi() {
  const { can } = useSession();
  const qc = useQueryClient();
  const actuals = useQuery({ queryKey: ['roi-actuals'], queryFn: () => api<Actuals>('/v1/roi/actuals') });
  const scenarios = useQuery({ queryKey: ['roi-scenarios'], queryFn: () => api<{ items: Scenario[] }>('/v1/roi/scenarios') });
  const [inputs, setInputs] = useState<RoiInputs>(blank);
  const [name, setName] = useState('');
  const [open, setOpen] = useState<Scenario | null>(null);
  const results = useMemo(() => {
    const parsed = roiInputsSchema.safeParse(inputs);
    return parsed.success ? computeRoi(parsed.data) : null;
  }, [inputs]);

  const create = useSave<object, Scenario>('POST', '/v1/roi/scenarios', [['roi-scenarios']], (s) => setOpen(s));
  const update = useSave<object, Scenario>('PUT', () => `/v1/roi/scenarios/${open?.id}`, [['roi-scenarios']], (s) => setOpen(s));

  const useOurs = () => {
    const a = actuals.data;
    if (!a) return;
    setInputs((i) => ({ ...i, fleetSize: Math.max(1, a.fleetSize), monthlyFuelSpend: a.monthlyFuelSpend, monthlyClaims: a.monthlyClaims, monthlyCargoLoss: a.monthlyCargoLoss, monthlyFreight: a.monthlyFreight }));
  };
  const set = (k: keyof RoiInputs, v: string) => setInputs((i) => ({ ...i, [k]: v === '' ? 0 : Number(v) }));
  const setRate = (c: RoiCase, k: keyof RoiInputs['rates']['base'], v: string) =>
    setInputs((i) => ({ ...i, rates: { ...i.rates, [c]: { ...i.rates[c], [k]: v === '' ? 0 : Number(v) } } }));
  const load = (s: Scenario) => {
    setOpen(s);
    setName(s.name);
    setInputs(roiInputsSchema.parse(s.inputs));
  };
  const remove = async (s: Scenario) => {
    await api(`/v1/roi/scenarios/${s.id}`, { method: 'DELETE' });
    if (open?.id === s.id) setOpen(null);
    await qc.invalidateQueries({ queryKey: ['roi-scenarios'] });
  };
  const a = actuals.data;

  return (
    <div className="flex flex-col gap-8 print:gap-5">
      <PageHeader
        title="Return on investment"
        description="What Viking costs against what it can save, in a cautious, expected and strong case. Start from your own figures and change any assumption."
        actions={<Button variant="secondary" onClick={() => window.print()} className="print:hidden"><Printer className="size-4" aria-hidden /> Print or save as PDF</Button>}
      />

      {a ? (
        <section className="flex flex-col gap-2 border-l-4 border-route bg-surface px-5 py-4 text-[15px] print:border-l-2">
          <p>
            Your last three months ({a.from} to {a.to}): {a.fleetSize} trucks, ₹{formatMoney(a.monthlyFuelSpend)} a month on fuel, ₹{formatMoney(a.monthlyFreight)} freight delivered.
            {a.baseline ? ` Baseline version ${a.baseline.versionNo}: ${a.baseline.kmPerLitre} km/l.` : ''}
          </p>
          <p>
            Savings so far: <strong className="tabular-nums">₹{formatMoney(a.verifiedSavingsPerMonth)} a month verified</strong>
            {a.pendingSavingsPerMonth ? `, ₹${formatMoney(a.pendingSavingsPerMonth)} a month still being checked` : ''}.
          </p>
          <div className="print:hidden"><Button variant="secondary" onClick={useOurs}>Use our figures</Button></div>
        </section>
      ) : actuals.error ? <ErrorNote error={actuals.error} /> : <Loading />}

      <div className="grid gap-10 lg:grid-cols-[minmax(0,22rem)_1fr]">
        <section className="flex flex-col gap-4" aria-label="Inputs">
          <h2 className="text-[20px] font-semibold">Your figures</h2>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Trucks">{(id) => <Input id={id} inputMode="numeric" value={String(inputs.fleetSize)} onChange={(e) => set('fleetSize', e.target.value)} />}</Field>
            <Field label="Over (months)">{(id) => <Input id={id} inputMode="numeric" value={String(inputs.horizonMonths)} onChange={(e) => set('horizonMonths', e.target.value)} />}</Field>
          </div>
          {MONEY_FIELDS.map(([k, label, hint]) => (
            <Field key={k} label={label} hint={hint}>{(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={String(inputs[k] as number)} onChange={(e) => set(k, e.target.value)} />}</Field>
          ))}
        </section>

        <section className="flex flex-col gap-5" aria-label="Results">
          <h2 className="text-[20px] font-semibold">Assumptions, % of each figure</h2>
          <Table head={['', ...ROI_CASES.map((c) => CASE_LABEL[c])]}>
            {RATE_FIELDS.map(([k, label]) => (
              <tr key={k}>
                <Td>{label}</Td>
                {ROI_CASES.map((c) => (
                  <Td key={c}>
                    <Input aria-label={`${label}, ${CASE_LABEL[c]} case, per cent`} className="w-20 text-right tabular-nums" inputMode="decimal" value={String(inputs.rates[c][k])} onChange={(e) => setRate(c, k, e.target.value)} />
                  </Td>
                ))}
              </tr>
            ))}
          </Table>
          <p className="text-[14px] text-muted">
            These are assumptions, not promises: Viking’s defaults ({DEFAULT_ROI_RATES.base.fuelPct}% fuel in the expected case) are typical for fleets that start tracking fuel and goods. Compare them with your verified savings above.
          </p>

          <h2 className="text-[20px] font-semibold">Result</h2>
          {!results ? (
            <p className="text-[15px] text-signal">Check the figures: trucks must be at least 1 and the period 3 to 60 months.</p>
          ) : (
            <Table head={['', ...ROI_CASES.map((c) => CASE_LABEL[c])]}>
              {([
                ['Saved a month', (r) => `₹${formatMoney(r.monthlySaving)}`],
                ['Cost a month', (r) => `₹${formatMoney(r.monthlyCost)}`],
                ['Net a month', (r) => `₹${formatMoney(r.netMonthly)}`],
                [`Net over ${inputs.horizonMonths} months`, (r) => `₹${formatMoney(r.net)}`],
                ['Pays back in', (r) => (r.paybackMonths === null ? 'Does not pay back' : r.paybackMonths === 0 ? 'Straight away' : `${r.paybackMonths} months`)],
                ['Return', (r) => (r.roiPct === null ? '–' : `${r.roiPct}%`)],
              ] as Array<[string, (r: NonNullable<typeof results>[number]) => string]>).map(([label, f], i) => (
                <tr key={label} className={i === 3 ? 'font-semibold' : ''}>
                  <Td>{label}</Td>
                  {results.map((r) => <Td key={r.case} className={`text-right tabular-nums ${r.netMonthly < 0 && i >= 2 ? 'text-[#a3341f]' : ''}`}>{f(r)}</Td>)}
                </tr>
              ))}
            </Table>
          )}

          {can('savings:write') ? (
            <div className="flex flex-wrap items-end gap-3 print:hidden">
              <Field label="Scenario name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="Board review, March" />}</Field>
              {open ? <Button busy={update.isPending} disabled={name.trim().length < 2} onClick={() => update.mutate({ name: name.trim(), inputs, version: open.version })}>Save changes</Button> : null}
              <Button variant={open ? 'secondary' : 'primary'} busy={create.isPending} disabled={name.trim().length < 2} onClick={() => create.mutate({ name: name.trim(), inputs })}>Save as new scenario</Button>
            </div>
          ) : null}
          {create.error ? <ErrorNote error={create.error} /> : null}
          {update.error ? <ErrorNote error={update.error} /> : null}
        </section>
      </div>

      <section className="flex flex-col gap-3 print:hidden">
        <h2 className="text-[20px] font-semibold">Saved scenarios</h2>
        {scenarios.isLoading ? <Loading /> : !scenarios.data?.items.length ? (
          <p className="text-[15px] text-muted">None yet. Save the figures above to compare them later.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule">
            {scenarios.data.items.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[15px]">
                <span><span className="font-medium">{s.name}</span><span className="ml-2 text-muted">{s.inputs.fleetSize} trucks over {s.inputs.horizonMonths} months</span></span>
                <span className="flex gap-2">
                  <Button variant="secondary" onClick={() => load(s)}>{open?.id === s.id ? 'Open' : 'Load'}</Button>
                  {can('savings:write') ? <Button variant="ghost" onClick={() => void remove(s)}>Delete</Button> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
