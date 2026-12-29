import { useQuery } from '@tanstack/react-query';
import { PLAN_FEATURES, PLAN_FEATURE_LABEL, type PlanFeature } from '@viking/domain';
import { useState } from 'react';
import { api } from '../lib/api';
import { useSave } from '../lib/form';
import { formatRupees } from '../lib/format';
import { Discounts, PriceCalculator, useDiscounts } from './PlatformDiscounts';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

interface Plan {
  id: string;
  name: string;
  fleetLimit: number;
  monthlyPrice: number;
  perTruck?: boolean;
  annualPrice?: number | null;
  onboardingFee?: number | null;
  minTrucks?: number | null;
  features?: PlanFeature[];
  historyDays?: number | null;
  geofenceLimit?: number | null;
  active: boolean;
  companies: number;
}
interface UsageRow {
  tenantId: string;
  name: string;
  status: 'ACTIVE' | 'SUSPENDED';
  planId: string | null;
  planName: string | null;
  monthlyPrice: number | null;
  listPrice?: number | null;
  billing?: 'MONTHLY' | 'YEARLY';
  yearlyPrice?: number | null;
  yearlyListPrice?: number | null;
  perTruck?: boolean;
  discountId?: string | null;
  discountName?: string | null;
  discountEnded?: boolean;
  fleetLimit: number;
  activeVehicles: number;
  people: number;
  trips: number;
  invoices: number;
  invoicedAmount: number;
  whatsappMessages: number;
  mapLookups: number;
  assistantQuestions?: number;
  fleet: { share: number; state: 'OK' | 'NEAR' | 'FULL' };
}
interface Usage {
  month: string;
  summary: { companies: number; monthlyRevenue: number; withoutPlan: number; nearLimit: number };
  items: UsageRow[];
}

const thisMonth = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
const num = new Intl.NumberFormat('en-IN');

export function PlatformUsage() {
  const [month, setMonth] = useState(thisMonth);
  const [editing, setEditing] = useState<Plan | 'new' | null>(null);
  const usage = useQuery({ queryKey: ['platform-usage', month], queryFn: () => api<Usage>(`/v1/platform/usage?month=${month}`), enabled: /^\d{4}-\d{2}$/.test(month) });
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => api<{ items: Plan[] }>('/v1/platform/plans') });
  const assign = useSave<{ id: string; planId: string | null; trucks?: number }>('PUT', (b) => `/v1/platform/tenants/${b.id}/plan`, [['platform-usage'], ['plans'], ['tenants']]);
  const discounts = useDiscounts();
  const giveDiscount = useSave<{ id: string; discountId: string | null }>('PUT', (b) => `/v1/platform/tenants/${b.id}/discount`, [['platform-usage'], ['discounts'], ['tenants']]);
  const setBilling = useSave<{ id: string; billing: 'MONTHLY' | 'YEARLY' }>('PUT', (b) => `/v1/platform/tenants/${b.id}/billing`, [['platform-usage'], ['tenants']]);
  const offered = (plans.data?.items ?? []).filter((p) => p.active);
  const s = usage.data?.summary;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Plans and usage"
        description="What each company has bought, and what it used in a month. Only counts are shown here; a company's own records stay with the company."
        actions={<Button onClick={() => setEditing('new')}>Add a plan</Button>}
      />

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[18px] font-semibold">Usage</h2>
          <Input aria-label="Month" type="month" className="w-auto" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value)} />
        </div>
        {s ? (
          <p className="text-[15px]">
            {s.companies} active {s.companies === 1 ? 'company' : 'companies'}, {formatRupees(s.monthlyRevenue)} a month from plans.
            {s.withoutPlan ? ` ${s.withoutPlan} not on a plan.` : ''}
            {s.nearLimit ? ` ${s.nearLimit} at or near the truck limit.` : ''}
          </p>
        ) : null}
        <ErrorNote error={assign.error} />
        {usage.isLoading ? (
          <Loading />
        ) : usage.error ? (
          <ErrorNote error={usage.error} />
        ) : !usage.data?.items.length ? (
          <Empty title="No companies yet">Onboard a company on the Companies page first.</Empty>
        ) : (
          <Table head={['Company', 'Plan', 'Trucks', 'People', 'Trips', 'Invoiced', 'WhatsApp', 'Map lookups', 'Assistant questions']}>
            {usage.data.items.map((r) => (
              <tr key={r.tenantId}>
                <Td>
                  <div className="font-medium">{r.name}</div>
                  {r.status === 'SUSPENDED' ? <Status value="Suspended" tone="neutral" /> : null}
                </Td>
                <Td>
                  <Select
                    aria-label={`Plan for ${r.name}`}
                    className="w-44"
                    value={r.planId ?? ''}
                    disabled={assign.isPending}
                    onChange={(e) => assign.mutate({ id: r.tenantId, planId: e.target.value || null })}
                  >
                    <option value="">No plan</option>
                    {(plans.data?.items ?? [])
                      .filter((p) => p.active || p.id === r.planId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </Select>
                  {r.monthlyPrice !== null ? (
                    <div className="mt-1 text-[13px] text-muted">
                      {r.billing === 'YEARLY' && r.yearlyPrice != null ? formatRupees(r.yearlyPrice) : formatRupees(r.monthlyPrice)} a {r.billing === 'YEARLY' && r.yearlyPrice != null ? 'year' : 'month'}
                      {r.perTruck ? ` for ${num.format(r.fleetLimit)} trucks` : ''}
                      {r.billing === 'YEARLY' && r.yearlyPrice != null ? (
                        r.yearlyListPrice && r.yearlyListPrice !== r.yearlyPrice ? <span> (list {formatRupees(r.yearlyListPrice)})</span> : null
                      ) : r.listPrice && r.listPrice !== r.monthlyPrice ? (
                        <span> (list {formatRupees(r.listPrice)})</span>
                      ) : null}
                    </div>
                  ) : null}
                  {r.planId ? (
                    <Select
                      aria-label={`How ${r.name} pays`}
                      className="mt-1 w-44"
                      value={r.billing ?? 'MONTHLY'}
                      disabled={setBilling.isPending}
                      onChange={(e) => setBilling.mutate({ id: r.tenantId, billing: e.target.value as 'MONTHLY' | 'YEARLY' })}
                    >
                      <option value="MONTHLY">Pays every month</option>
                      <option value="YEARLY">Pays once a year</option>
                    </Select>
                  ) : null}
                  {r.planId ? (
                    <Select
                      aria-label={`Discount for ${r.name}`}
                      className="mt-1 w-44"
                      value={r.discountId ?? ''}
                      disabled={giveDiscount.isPending}
                      onChange={(e) => giveDiscount.mutate({ id: r.tenantId, discountId: e.target.value || null })}
                    >
                      <option value="">No discount</option>
                      {(discounts.data?.items ?? [])
                        .filter((d) => d.active || d.id === r.discountId)
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                    </Select>
                  ) : null}
                  {r.discountEnded ? <div className="mt-1 text-[13px] text-muted">This discount's months have run out.</div> : null}
                  {r.perTruck && r.planId ? (
                    <button
                      type="button"
                      className="mt-1 text-[13px] text-route underline"
                      disabled={assign.isPending}
                      onClick={() => {
                        const n = Number(prompt(`Trucks ${r.name} subscribes to:`, String(r.fleetLimit)));
                        if (Number.isInteger(n) && n > 0) assign.mutate({ id: r.tenantId, planId: r.planId, trucks: n });
                      }}
                    >
                      Change trucks subscribed
                    </button>
                  ) : null}
                </Td>
                <Td>
                  <span className="tabular-nums">
                    {num.format(r.activeVehicles)} of {num.format(r.fleetLimit)}
                  </span>
                  {r.fleet.state !== 'OK' ? (
                    <div className="mt-1">
                      <Status value={r.fleet.state === 'FULL' ? 'At the limit' : 'Nearly full'} tone={r.fleet.state === 'FULL' ? 'exception' : 'attention'} />
                    </div>
                  ) : null}
                </Td>
                <Td className="tabular-nums">{num.format(r.people)}</Td>
                <Td className="tabular-nums">{num.format(r.trips)}</Td>
                <Td>
                  <span className="tabular-nums">{num.format(r.invoices)}</span>
                  {r.invoices ? <div className="text-[13px] text-muted">{formatRupees(r.invoicedAmount)}</div> : null}
                </Td>
                <Td className="tabular-nums">{num.format(r.whatsappMessages)}</Td>
                <Td className="tabular-nums">{num.format(r.mapLookups)}</Td>
                <Td className="tabular-nums">{num.format(r.assistantQuestions ?? 0)}</Td>
              </tr>
            ))}
          </Table>
        )}
        <p className="text-[13px] text-muted">Trucks and people are as of now. Trips, invoices, WhatsApp messages, map lookups and assistant questions are for the chosen month, in India time.</p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[18px] font-semibold">Plans</h2>
        {plans.isLoading ? (
          <Loading />
        ) : plans.error ? (
          <ErrorNote error={plans.error} />
        ) : !plans.data?.items.length ? (
          <Empty title="No plans yet" action={<Button onClick={() => setEditing('new')}>Add a plan</Button>}>
            A plan sets how many trucks a company may run and what it pays each month.
          </Empty>
        ) : (
          <Table head={['Plan', 'Trucks allowed', 'Price a month', 'Includes', 'Companies', '']}>
            {plans.data.items.map((p) => (
              <tr key={p.id}>
                <Td>
                  <span className="font-medium">{p.name}</span> {!p.active ? <Status value="No longer offered" tone="neutral" /> : null}
                </Td>
                <Td className="tabular-nums">{p.perTruck ? `As subscribed, ${num.format(p.minTrucks ?? 1)} or more` : num.format(p.fleetLimit)}</Td>
                <Td className="tabular-nums">
                  {formatRupees(p.monthlyPrice)}{p.perTruck ? ' a truck' : ''}
                  {p.annualPrice ? <div className="text-[13px] text-muted">{formatRupees(p.annualPrice)} a year{p.perTruck ? ' a truck' : ''}</div> : null}
                  {p.onboardingFee ? <div className="text-[13px] text-muted">{formatRupees(p.onboardingFee)} to set up</div> : null}
                </Td>
                <Td>{!p.features || p.features.length === PLAN_FEATURES.length ? 'Everything' : `${p.features.length} of ${PLAN_FEATURES.length} switches`}</Td>
                <Td className="tabular-nums">{p.companies}</Td>
                <Td className="text-right">
                  <Button variant="secondary" onClick={() => setEditing(p)}>
                    Change
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {offered.length === 0 && plans.data?.items.length ? <p className="text-[13px] text-muted">None of your plans is on offer, so companies cannot be moved to one.</p> : null}
      </section>

      {offered.length ? <PriceCalculator plans={offered.map((p) => ({ ...p, perTruck: p.perTruck ?? false }))} discounts={discounts.data?.items ?? []} /> : null}

      <Discounts discounts={discounts.data?.items ?? []} loading={discounts.isLoading} error={discounts.error} />

      {editing ? <PlanSheet plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function PlanSheet({ plan, onClose }: { plan: Plan | null; onClose: () => void }) {
  const [name, setName] = useState(plan?.name ?? '');
  const [fleetLimit, setFleetLimit] = useState(plan ? String(plan.fleetLimit) : '');
  const [price, setPrice] = useState(plan ? String(plan.monthlyPrice) : '');
  const [active, setActive] = useState(plan?.active ?? true);
  const [perTruck, setPerTruck] = useState(plan?.perTruck ?? false);
  const [annual, setAnnual] = useState(plan?.annualPrice ? String(plan.annualPrice) : '');
  const [onboarding, setOnboarding] = useState(plan?.onboardingFee ? String(plan.onboardingFee) : '');
  const [minTrucks, setMinTrucks] = useState(plan?.minTrucks ? String(plan.minTrucks) : '');
  const [historyDays, setHistoryDays] = useState(plan?.historyDays ? String(plan.historyDays) : '');
  const [geofenceLimit, setGeofenceLimit] = useState(plan?.geofenceLimit ? String(plan.geofenceLimit) : '');
  const [features, setFeatures] = useState<Set<PlanFeature>>(new Set(plan?.features ?? PLAN_FEATURES));
  const save = useSave<unknown>(plan ? 'PUT' : 'POST', plan ? `/v1/platform/plans/${plan.id}` : '/v1/platform/plans', [['plans'], ['platform-usage'], ['tenants']], onClose);
  return (
    <Sheet open title={plan ? 'Change the plan' : 'Add a plan'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ name, fleetLimit: perTruck ? Number(minTrucks || fleetLimit || 1) : Number(fleetLimit), monthlyPrice: Number(price), perTruck, annualPrice: annual ? Number(annual) : null, onboardingFee: onboarding ? Number(onboarding) : null, minTrucks: minTrucks ? Number(minTrucks) : null, features: PLAN_FEATURES.filter((f) => features.has(f)), historyDays: historyDays ? Number(historyDays) : null, geofenceLimit: geofenceLimit ? Number(geofenceLimit) : null, active });
        }}
      >
        <Field label="Name" hint="For example: Starter." error={save.errors['name']}>
          {(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />}
        </Field>
        <label className="flex items-start gap-2 text-[15px]">
          <input type="checkbox" className="mt-1 accent-[#1e5b3f]" checked={perTruck} onChange={(e) => setPerTruck(e.target.checked)} />
          <span>
            Priced per truck
            <span className="block text-[13px] text-muted">Each company subscribes to its own number of trucks and pays the price below for each one.</span>
          </span>
        </label>
        {perTruck ? (
          <Field label="Fewest trucks a company pays for" hint="For example 5." error={save.errors['minTrucks']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} value={minTrucks} onChange={(e) => setMinTrucks(e.target.value)} required />}
          </Field>
        ) : (
        <Field
          label="Trucks allowed"
          hint={plan?.companies ? `Changing this changes the limit for the ${plan.companies} ${plan.companies === 1 ? 'company' : 'companies'} on this plan. Trucks they already have stay.` : 'Most active trucks a company on this plan can have.'}
          error={save.errors['fleetLimit']}
        >
          {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} value={fleetLimit} onChange={(e) => setFleetLimit(e.target.value)} required />}
        </Field>
        )}
        <Field label={perTruck ? 'Price a month for each truck (₹)' : 'Price a month (₹)'} hint="Before GST. Viking records this; it does not bill the company." error={save.errors['monthlyPrice']}>
          {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={perTruck ? 'Price a year for each truck (₹)' : 'Price a year (₹)'} hint="Optional." error={save.errors['annualPrice']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} step="0.01" value={annual} onChange={(e) => setAnnual(e.target.value)} />}
          </Field>
          <Field label="One-time set-up fee (₹)" hint="Optional." error={save.errors['onboardingFee']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} step="0.01" value={onboarding} onChange={(e) => setOnboarding(e.target.value)} />}
          </Field>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[14px] font-medium">What the plan includes</legend>
          <p className="text-[13px] text-muted">
            Trips, the driver app, invoices and receipts, fuel and expense entry, the live map, marked places, trucks and people are part of every plan. These are the parts a plan switches on.
            {plan?.companies ? ` Changes apply at once to the ${plan.companies} ${plan.companies === 1 ? 'company' : 'companies'} on this plan.` : ''}
          </p>
          {PLAN_FEATURES.map((f) => (
            <label key={f} className="flex items-start gap-2 text-[15px]">
              <input
                type="checkbox"
                className="mt-1 accent-[#1e5b3f]"
                checked={features.has(f)}
                onChange={(e) =>
                  setFeatures((s) => {
                    const n = new Set(s);
                    if (e.target.checked) n.add(f);
                    else n.delete(f);
                    return n;
                  })
                }
              />
              <span>
                {PLAN_FEATURE_LABEL[f].name}
                <span className="block text-[13px] text-muted">{PLAN_FEATURE_LABEL[f].what}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Days of location history" hint="7 to 90. Empty means 90, the most Viking keeps." error={save.errors['historyDays']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={7} max={90} value={historyDays} onChange={(e) => setHistoryDays(e.target.value)} />}
          </Field>
          <Field label="Marked places allowed" hint="Empty means no limit." error={save.errors['geofenceLimit']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} max={10000} value={geofenceLimit} onChange={(e) => setGeofenceLimit(e.target.value)} />}
          </Field>
        </div>
        {plan ? (
          <label className="flex items-center gap-2 text-[15px]">
            <input type="checkbox" className="accent-[#1e5b3f]" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Still offered to companies
          </label>
        ) : null}
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={save.isPending}>
            Save plan
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
