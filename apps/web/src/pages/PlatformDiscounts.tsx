import { useQuery } from '@tanstack/react-query';
import { DISCOUNT_KINDS, DISCOUNT_KIND_LABEL, describeDiscount, priceQuote, type Billing, type DiscountKind, type DiscountTerms, type PlanPrices } from '@viking/domain';
import { useState } from 'react';
import { api } from '../lib/api';
import { useSave } from '../lib/form';
import { formatRupees } from '../lib/format';
import { Button, Empty, ErrorNote, Field, Input, Loading, Select, Sheet, Status, Table, Td } from '../components/ui';

export interface Discount extends DiscountTerms {
  id: string;
  name: string;
  kind: DiscountKind;
  active: boolean;
  companies: number;
}
export interface PricedPlan extends PlanPrices {
  id: string;
  name: string;
  active: boolean;
}

export const useDiscounts = () => useQuery({ queryKey: ['discounts'], queryFn: () => api<{ items: Discount[] }>('/v1/platform/discounts') });

// ------------------------------------------------------------------ calculator
/** Works out what a company would pay: for one truck and for the number of trucks chosen. */
export function PriceCalculator({ plans, discounts }: { plans: PricedPlan[]; discounts: Discount[] }) {
  const [planId, setPlanId] = useState('');
  const [discountId, setDiscountId] = useState('');
  const [trucks, setTrucks] = useState('10');
  const [billing, setBilling] = useState<Billing>('MONTHLY');
  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  const discount = discounts.find((d) => d.id === discountId) ?? null;
  if (!plan) return null;
  const count = Math.max(1, Math.floor(Number(trucks) || 1));
  const q = priceQuote({ plan, trucks: count, billing, discount });
  const period = billing === 'YEARLY' ? 'a year' : 'a month';
  // Whole rupees as usual; paise only where a discount leaves some, so the columns still add up.
  const money = (n: number) => (Number.isInteger(n) ? formatRupees(n) : `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

  return (
    <section className="flex flex-col gap-4" aria-labelledby="calc-heading">
      <div>
        <h2 id="calc-heading" className="text-[18px] font-semibold">Price calculator</h2>
        <p className="text-[14px] text-muted">Work out a quote before you give it. Nothing here is saved or sent to anyone.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Plan">
          {(id) => (
            <Select id={id} value={plan.id} onChange={(e) => setPlanId(e.target.value)}>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Trucks" hint={plan.perTruck && plan.minTrucks ? `Fewest charged for: ${plan.minTrucks}.` : undefined}>
          {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} max={100000} value={trucks} onChange={(e) => setTrucks(e.target.value)} />}
        </Field>
        <Field label="Paid">
          {(id) => (
            <Select id={id} value={billing} onChange={(e) => setBilling(e.target.value as Billing)}>
              <option value="MONTHLY">Every month</option>
              <option value="YEARLY">Once a year</option>
            </Select>
          )}
        </Field>
        <Field label="Discount">
          {(id) => (
            <Select id={id} value={discountId} onChange={(e) => setDiscountId(e.target.value)}>
              <option value="">No discount</option>
              {discounts
                .filter((d) => d.active)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </Select>
          )}
        </Field>
      </div>

      {!plan.perTruck ? <p className="text-[14px] text-muted">{plan.name} has one price for the company, whatever the number of trucks.</p> : null}
      {q.billedTrucks !== q.trucks ? (
        <p className="border-l-[3px] border-marigold bg-marigold-tint px-3 py-2 text-[14px]">
          {plan.name} is charged for at least {q.billedTrucks} trucks, so {q.trucks} {q.trucks === 1 ? 'truck is' : 'trucks are'} charged as {q.billedTrucks}.
        </p>
      ) : null}

      <div className="overflow-x-auto" aria-live="polite">
        <table className="w-full min-w-[560px] border-collapse text-left text-[15px]">
          <thead>
            <tr className="border-b-2 border-ink text-[14px]">
              <th scope="col" className="py-2 pr-4 font-semibold">{period === 'a year' ? 'For a year' : 'For a month'}</th>
              <th scope="col" className="py-2 pr-4 text-right font-semibold">One truck</th>
              <th scope="col" className="py-2 text-right font-semibold">
                {plan.perTruck ? `${q.billedTrucks} trucks` : 'The company'}
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            <tr className="border-b border-rule">
              <th scope="row" className="py-2 pr-4 font-normal text-ink-soft">List price</th>
              <td className="py-2 pr-4 text-right">{money(q.perTruck.list)}</td>
              <td className="py-2 text-right">{money(q.total.list)}</td>
            </tr>
            <tr className="border-b border-rule">
              <th scope="row" className="py-2 pr-4 font-normal text-ink-soft">
                Discount{q.percentOff ? ` (${q.percentOff}%)` : ''}
              </th>
              <td className="py-2 pr-4 text-right">{q.perTruck.discount ? `− ${money(q.perTruck.discount)}` : money(0)}</td>
              <td className="py-2 text-right">{q.total.discount ? `− ${money(q.total.discount)}` : money(0)}</td>
            </tr>
            <tr className="border-b-2 border-ink text-[17px] font-semibold">
              <th scope="row" className="py-2.5 pr-4">After discount</th>
              <td className="py-2.5 pr-4 text-right">{money(q.perTruck.net)}</td>
              <td className="py-2.5 text-right">{money(q.total.net)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <dl className="grid gap-x-8 gap-y-1 text-[15px] sm:grid-cols-[auto_1fr]">
        {q.implementation.list ? (
          <>
            <dt className="text-ink-soft">One-time implementation</dt>
            <dd className="tabular-nums">
              {money(q.implementation.net)}
              {q.implementation.discount ? <span className="text-muted"> (list {money(q.implementation.list)}, less {money(q.implementation.discount)})</span> : null}
            </dd>
          </>
        ) : null}
        <dt className="text-ink-soft">First bill</dt>
        <dd className="font-semibold tabular-nums">
          {money(q.firstBill)} <span className="font-normal text-muted">({period === 'a year' ? 'first year' : 'first month'} plus implementation)</span>
        </dd>
        {q.discountMonths ? (
          <>
            <dt className="text-ink-soft">After {q.discountMonths} months</dt>
            <dd className="tabular-nums">
              Back to {money(priceQuote({ plan, trucks: count, billing }).total.net)} {period}
            </dd>
          </>
        ) : null}
      </dl>
      <p className="text-[13px] text-muted">All amounts are before GST. Hardware, SIM cards and WhatsApp message charges are separate.</p>
    </section>
  );
}

// ------------------------------------------------------------------ list
export function Discounts({ discounts, loading, error }: { discounts: Discount[]; loading: boolean; error: unknown }) {
  const [editing, setEditing] = useState<Discount | 'new' | null>(null);
  return (
    <section className="flex flex-col gap-3" aria-labelledby="discounts-heading">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 id="discounts-heading" className="text-[18px] font-semibold">Discounts</h2>
          <p className="text-[14px] text-muted">Discounts you can give a company on its subscription. Give one from the Usage table above.</p>
        </div>
        <Button variant="secondary" onClick={() => setEditing('new')}>
          Add a discount
        </Button>
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorNote error={error} />
      ) : !discounts.length ? (
        <Empty title="No discounts yet" action={<Button onClick={() => setEditing('new')}>Add a discount</Button>}>
          For example: 10% off for the first year, ₹200 off each truck, or a percentage that grows with the number of trucks.
        </Empty>
      ) : (
        <Table head={['Discount', 'What it gives', 'Companies', '']}>
          {discounts.map((d) => (
            <tr key={d.id}>
              <Td>
                <span className="font-medium">{d.name}</span> {!d.active ? <Status value="No longer offered" tone="neutral" /> : null}
                <div className="text-[13px] text-muted">{DISCOUNT_KIND_LABEL[d.kind].name}</div>
              </Td>
              <Td>{describeDiscount(d)}</Td>
              <Td className="tabular-nums">{d.companies}</Td>
              <Td className="text-right">
                <Button variant="secondary" onClick={() => setEditing(d)}>
                  Change
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {editing ? <DiscountSheet discount={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </section>
  );
}

function DiscountSheet({ discount, onClose }: { discount: Discount | null; onClose: () => void }) {
  const [name, setName] = useState(discount?.name ?? '');
  const [kind, setKind] = useState<DiscountKind>(discount?.kind ?? 'PERCENT');
  const [percent, setPercent] = useState(discount?.percent ? String(discount.percent) : '');
  const [amount, setAmount] = useState(discount?.amountPerTruck ? String(discount.amountPerTruck) : '');
  const [tiers, setTiers] = useState<Array<{ fromTrucks: string; percent: string }>>(
    discount?.tiers.length ? discount.tiers.map((t) => ({ fromTrucks: String(t.fromTrucks), percent: String(t.percent) })) : [{ fromTrucks: '10', percent: '5' }],
  );
  const [implementation, setImplementation] = useState(discount?.implementationPercent ? String(discount.implementationPercent) : '');
  const [months, setMonths] = useState(discount?.months ? String(discount.months) : '');
  const [active, setActive] = useState(discount?.active ?? true);
  const save = useSave<unknown>(discount ? 'PUT' : 'POST', discount ? `/v1/platform/discounts/${discount.id}` : '/v1/platform/discounts', [['discounts'], ['platform-usage']], onClose);
  const setTier = (i: number, key: 'fromTrucks' | 'percent', v: string) => setTiers((ts) => ts.map((t, j) => (j === i ? { ...t, [key]: v } : t)));

  return (
    <Sheet open title={discount ? 'Change the discount' : 'Add a discount'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            name,
            kind,
            percent: kind === 'PERCENT' ? Number(percent) : null,
            amountPerTruck: kind === 'AMOUNT_PER_TRUCK' ? Number(amount) : null,
            tiers: kind === 'VOLUME' ? tiers.filter((t) => t.fromTrucks && t.percent).map((t) => ({ fromTrucks: Number(t.fromTrucks), percent: Number(t.percent) })) : [],
            implementationPercent: implementation ? Number(implementation) : null,
            months: months ? Number(months) : null,
            active,
          });
        }}
      >
        <Field label="Name" hint="For example: Launch offer, 10% for a year." error={save.errors['name']}>
          {(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />}
        </Field>
        <Field label="How it works" hint={DISCOUNT_KIND_LABEL[kind].what}>
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={kind} onChange={(e) => setKind(e.target.value as DiscountKind)}>
              {DISCOUNT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {DISCOUNT_KIND_LABEL[k].name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {kind === 'PERCENT' ? (
          <Field label="Percentage off each truck" error={save.errors['percent']}>
            {(id) => <Input id={id} type="number" min={0.01} max={100} step="0.01" value={percent} onChange={(e) => setPercent(e.target.value)} required />}
          </Field>
        ) : null}
        {kind === 'AMOUNT_PER_TRUCK' ? (
          <Field label="Rupees off each truck, each month (₹)" hint="Before GST. On a yearly bill it is taken off twelve times." error={save.errors['amountPerTruck']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />}
          </Field>
        ) : null}
        {kind === 'VOLUME' ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[14px] font-medium">Steps</legend>
            <p className="text-[13px] text-muted">A company gets the percentage of the highest step it reaches, on all its trucks.</p>
            {tiers.map((t, i) => (
              <div key={i} className="flex items-end gap-2">
                <Field label="From this many trucks">
                  {(id) => <Input id={id} type="number" min={1} value={t.fromTrucks} onChange={(e) => setTier(i, 'fromTrucks', e.target.value)} required />}
                </Field>
                <Field label="Percentage off">
                  {(id) => <Input id={id} type="number" min={0.01} max={100} step="0.01" value={t.percent} onChange={(e) => setTier(i, 'percent', e.target.value)} required />}
                </Field>
                {tiers.length > 1 ? (
                  <Button type="button" variant="ghost" onClick={() => setTiers((ts) => ts.filter((_, j) => j !== i))}>
                    Remove
                  </Button>
                ) : null}
              </div>
            ))}
            {tiers.length < 8 ? (
              <Button type="button" variant="secondary" className="self-start" onClick={() => setTiers((ts) => [...ts, { fromTrucks: '', percent: '' }])}>
                Add a step
              </Button>
            ) : null}
            {save.errors['tiers'] ? <p className="text-[14px] text-signal">{save.errors['tiers']}</p> : null}
          </fieldset>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Percentage off implementation" hint="Optional. Off the one-time fee." error={save.errors['implementationPercent']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} max={100} step="0.01" value={implementation} onChange={(e) => setImplementation(e.target.value)} />}
          </Field>
          <Field label="Lasts (months)" hint="Empty: for as long as the company subscribes." error={save.errors['months']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} max={60} value={months} onChange={(e) => setMonths(e.target.value)} />}
          </Field>
        </div>
        {discount ? (
          <label className="flex items-center gap-2 text-[15px]">
            <input type="checkbox" className="accent-[#1e5b3f]" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Still offered to companies
          </label>
        ) : null}
        {discount?.companies ? (
          <p className="text-[13px] text-muted">
            Changes apply at once to the {discount.companies} {discount.companies === 1 ? 'company' : 'companies'} that have this discount.
          </p>
        ) : null}
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={save.isPending}>
            Save discount
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
