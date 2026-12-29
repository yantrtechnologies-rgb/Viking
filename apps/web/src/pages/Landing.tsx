import type { CSSProperties, ReactNode } from 'react';
import { inPhoneApp } from '../lib/phoneApp';
import { PLAN_COMPARISON, STANDARD_PLANS } from '@viking/domain';
import { Highway } from '../components/Highway';

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const TIER = { S: 0, P: 1, E: 2 } as const;

/** What Viking does, said the way a transport office would say it. The first four match the trucks on the road above. */
const LANES: Array<{ name: string; colour: string; line: string; does: string[] }> = [
  {
    name: 'Trips',
    colour: '#1e5b3f',
    line: 'From the customer’s call to the signed delivery note.',
    does: ['Book a trip, assign the truck and driver, and follow every stage', 'Many pickups and many drops on one trip', 'Regular bookings that raise themselves on the days you choose', 'A board and a calendar of what is loading, on the road and unloading'],
  },
  {
    name: 'Tracking',
    colour: '#2c5e9e',
    line: 'Where every truck is, and what it did on the way.',
    does: ['Live map from GPS trackers, tracker companies or the driver’s phone', 'The road a trip took, with stops, distance and playback', 'Alerts for speeding, long stops, late delivery, off route, fuel drops and SOS', 'Alerts on WhatsApp and email, and a tracking link for your customer'],
  },
  {
    name: 'Billing',
    colour: '#e3a21a',
    line: 'Bill what was agreed, and know who still owes you.',
    does: ['Rate cards and quotations by trip, tonne or kilometre', 'GST invoices, credit notes and detention worked out from the trip', 'Payments, TDS and what each customer owes, by age', 'Vouchers sent to Tally'],
  },
  {
    name: 'Fleet',
    colour: '#66707f',
    line: 'Your own trucks and the ones you run for their owners.',
    does: ['Documents, with a warning before any of them expires', 'Service, tyres, fuel and expenses, with checks for anything odd', 'Fleet owners get their own login and see only their trucks', 'Settlements for leased trucks, worked out and ready to pay'],
  },
  {
    name: 'Reports',
    colour: '#1c2533',
    line: 'Which trips, trucks and customers actually make money.',
    does: ['Profit by trip, truck, customer, lane and fleet owner', 'Scorecards for trucks and drivers', 'Revenue protection: delivered but not billed, billed but not paid'],
  },
  {
    name: 'Driver app',
    colour: '#b83a26',
    line: 'On the driver’s own phone, even without signal.',
    does: ['Today’s trips and each stage in one tap', 'Photos of goods and the signed delivery note', 'Fuel and expenses from the road, attendance, and an SOS button'],
  },
];

/** What goes wrong in a transport office today, in the words people use, and what Viking does about it. */
const PROBLEMS: Array<[string, string]> = [
  ['“Where is the truck?” calls, all day long', 'Every vehicle is on a live map, and the customer gets a link to follow their own load.'],
  ['Trips delivered but never billed, bills sent but never paid', 'Viking lists every delivered trip with no invoice and every invoice with no payment, by age.'],
  ['The signed delivery note reaches the office a week late', 'The driver photographs it on delivery, so billing can start the same day.'],
  ['Diesel and road expenses that nobody can check', 'Fuel and expenses are matched against the trip and distance, and anything odd is flagged.'],
  ['Insurance, permit or fitness expires and the truck is stopped', 'Each document has its expiry date, with a warning well before it.'],
  ['Fleet owners argue over what they are owed', 'Settlements are worked out from the trips themselves, and each owner can see their own trucks and figures.'],
  ['Nobody knows which truck, customer or lane makes money', 'Profit is shown by trip, truck, customer, lane and fleet owner.'],
  ['Registers, Excel sheets and WhatsApp groups that never agree', 'One record of every trip, truck and rupee, with vouchers sent on to Tally.'],
];

const FOR: Array<[string, string]> = [
  ['Transport companies', 'The office runs trips, billing and the fleet from one screen, with each person seeing what their role allows.'],
  ['Fleet owners', 'Owners who hand their trucks to a transport company see their own trucks, trips and settlements, and nothing else.'],
  ['Drivers and helpers', 'A phone app in plain language. It keeps working where there is no signal and catches up later.'],
];

/** The first screen fades between these, in this order. */
const SLIDES = [
  { src: '/landing/truck-highway.webp', alt: 'A painted Indian goods truck and a car on a highway' },
  { src: '/landing/expressway.webp', alt: 'Cars on a wide expressway under a cloudy sky' },
  { src: '/landing/ghat-trucks.webp', alt: 'Two loaded trucks on a wet hill road' },
];

/** Tags that ride the road photographed from above. `lane` is how far down the picture the lane sits. */
const TAGS: Array<{ plate: string; note: string; lane: string; time: string; wait: string; rest: string; dot: string; back?: boolean }> = [
  { plate: 'OD 02 VK 0001', note: 'On the road', lane: '31%', time: '21s', wait: '-3s', rest: '12vw', dot: '#3fae78' },
  { plate: 'OD 15 VK 0003', note: 'On the road', lane: '40%', time: '28s', wait: '-15s', rest: '58vw', dot: '#3fae78' },
  { plate: 'OD 05 VK 0002', note: 'Reaching in 40 min', lane: '60%', time: '24s', wait: '-9s', rest: '30vw', dot: '#e3a21a', back: true },
  { plate: 'OD 19 VK 0004', note: 'On the road', lane: '69%', time: '32s', wait: '-22s', rest: '72vw', dot: '#3fae78', back: true },
];

const VEHICLES = [
  { src: '/landing/truck-green-road.webp', alt: 'A truck on a narrow road through green fields', label: 'Long-haul trucks' },
  { src: '/landing/delivery-van.webp', alt: 'A white delivery van on a tree-lined city road', label: 'Delivery vans' },
  { src: '/landing/motorway.webp', alt: 'Trucks and cars on a motorway seen from the air', label: 'Highway runs' },
  { src: '/landing/van-yard.webp', alt: 'A row of white vans parked in a yard', label: 'A whole yard of vehicles' },
  { src: '/landing/truck-in-mist.webp', alt: 'A truck with its lights on, on a misty hill road', label: 'Night and bad weather' },
  { src: '/landing/city-traffic.webp', alt: 'City traffic seen from above, with cars and a truck', label: 'Cars and city traffic' },
];

/**
 * The page a visitor sees before signing in: what Viking is, over a highway of trucks, with
 * the sign-in beside it. `children` is the sign-in itself.
 */
export function Landing({ children }: { children: ReactNode }) {
  // Inside the phone app: the sign-in alone, with no website around it.
  if (inPhoneApp()) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-[440px] flex-col justify-center gap-6 px-5 py-10">
        <div>
          <p className="font-plate text-[34px] font-bold leading-none tracking-[0.02em]">Viking</p>
          <div className="mt-2 h-[4px] w-12 bg-marigold" aria-hidden />
          <p className="mt-4 text-[15px] text-muted">For office staff and fleet owners.</p>
        </div>
        {children}
        <a href="/driver" className="text-[14px] text-muted underline">
          Driver? Sign in with your Employee ID
        </a>
      </main>
    );
  }
  return (
    <div className="min-h-dvh bg-paper">
      <div className="relative overflow-hidden bg-ink text-white lg:min-h-[max(720px,100dvh)]">
        {/* Real roads behind the headline, fading from one to the next. */}
        <div className="absolute inset-0" aria-hidden>
          {SLIDES.map((p, i) => (
            <img key={p.src} className="ph-slide" src={p.src} alt="" fetchPriority={i === 0 ? 'high' : 'low'} style={{ '--at': `${i * 8}s` } as CSSProperties} />
          ))}
          <div className="absolute inset-0 hidden bg-[linear-gradient(90deg,rgba(20,27,38,0.9)_0%,rgba(20,27,38,0.62)_38%,rgba(20,27,38,0.1)_100%)] lg:block" />
          <div className="absolute inset-x-0 bottom-0 h-32 bg-[linear-gradient(180deg,transparent,rgba(20,27,38,0.85))]" />
          {/* On a phone the words are at the top: shade there, and let the picture show below. */}
          <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(20,27,38,0.78)_0%,rgba(20,27,38,0.6)_300px,rgba(20,27,38,0.12)_520px)] lg:hidden" />
        </div>

        <header className="relative z-10 mx-auto flex max-w-[1180px] items-center justify-between px-6 py-5">
          <p className="font-plate text-[26px] font-bold tracking-[0.02em]">Viking</p>
          <nav aria-label="On this page" className="flex items-center gap-6 text-[15px]">
            <a href="#problems-heading" className="hidden text-[#dfe4ea] hover:text-white sm:inline">
              Problems it solves
            </a>
            <a href="#pricing" className="hidden text-[#dfe4ea] hover:text-white sm:inline">
              Pricing
            </a>
            <a href="#what-viking-does" className="hidden text-[#dfe4ea] hover:text-white sm:inline">
              What it does
            </a>
            <a href="/driver" className="hidden text-[#dfe4ea] hover:text-white sm:inline">
              Driver app
            </a>
            <a href="#sign-in" className="rounded-md border border-white/30 px-3 py-1.5 hover:bg-white/10 lg:hidden">
              Sign in
            </a>
          </nav>
        </header>

        <div className="relative z-10 mx-auto grid max-w-[1180px] gap-10 px-6 pb-56 pt-6 lg:grid-cols-[1fr_400px] lg:pb-14 lg:items-start lg:pt-12">
          <div className="max-w-[35rem]">
            <h1 className="[text-shadow:0_1px_12px_rgba(20,27,38,0.6)] text-[clamp(34px,5.2vw,58px)] font-semibold leading-[1.04] tracking-[-0.015em]">Every truck, trip and rupee, on one road.</h1>
            <p className="mt-5 max-w-[46ch] text-[18px] leading-relaxed text-white [text-shadow:0_1px_8px_rgba(20,27,38,0.8)] lg:text-[#dfe4ea]">
              Viking runs a transport business from the first booking to the last payment: trips, live tracking, billing and the fleet, for your own trucks and the ones you run for their owners.
            </p>
            {/* A trip drawn as a route: the dashes run and the truck's dot travels it. */}
            <svg viewBox="0 0 600 130" className="mt-10 hidden w-full max-w-[520px] lg:block" role="img" aria-label="A truck travelling from Sambalpur through Cuttack to Bhubaneswar">
              <path className="ph-route-line" d="M14 86 C 110 20, 190 112, 292 62 S 470 18, 586 48" fill="none" stroke="#e3a21a" strokeWidth="3" strokeLinecap="round" />
              {[
                [14, 86, 'Sambalpur', 'start'],
                [292, 62, 'Cuttack', 'middle'],
                [586, 48, 'Bhubaneswar', 'end'],
              ].map(([x, y, name, anchor]) => (
                <g key={name as string}>
                  <circle cx={x as number} cy={y as number} r="6" fill="#1c2533" stroke="#fff" strokeWidth="2.5" />
                  <text x={x as number} y={(y as number) + 28} textAnchor={anchor as 'start' | 'middle' | 'end'} fill="#fff" fontSize="15" fontWeight="600">
                    {name}
                  </text>
                </g>
              ))}
              <g className="ph-route-dot">
                <circle className="ph-pulse" r="7" fill="#3fae78" />
                <circle r="7" fill="#3fae78" stroke="#fff" strokeWidth="2" />
              </g>
            </svg>
          </div>
          <section id="sign-in" aria-label="Sign in" className="rounded-[10px] bg-surface p-6 text-ink shadow-[0_18px_50px_rgba(0,0,0,0.45)] sm:p-7">
            {children}
          </section>
        </div>
      </div>

      <section aria-labelledby="problems-heading" className="bg-surface">
        <div className="mx-auto max-w-[1180px] px-6 py-16 lg:py-20">
          <h2 id="problems-heading" className="text-[clamp(26px,3.4vw,38px)] font-semibold leading-[1.1] tracking-[-0.01em]">
            The problems Viking takes off your desk
          </h2>
          <p className="mt-3 max-w-[62ch] text-[17px] leading-relaxed text-ink-soft">Running trucks is hard enough on the road. These are the things that go wrong in the office, and what Viking does about each.</p>
          <dl className="mt-10">
            {PROBLEMS.map(([problem, answer]) => (
              <div key={problem} className="grid gap-x-12 gap-y-2 border-t border-rule py-5 md:grid-cols-2">
                <dt className="border-l-[4px] border-signal pl-4 text-[18px] font-semibold leading-snug">{problem}</dt>
                <dd className="border-l-[4px] border-route pl-4 text-[17px] leading-snug text-ink-soft">{answer}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* A real road from above, with the kind of tags the live map shows. */}
      <section aria-labelledby="live-heading" className="relative h-[340px] overflow-hidden bg-ink text-white sm:h-[420px]">
        <img className="ph-pan" src="/landing/road-from-above.webp" alt="A dual carriageway seen from directly above, with a lorry and cars" loading="lazy" />
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(20,27,38,0.82)_0%,rgba(20,27,38,0.15)_30%,rgba(20,27,38,0.15)_74%,rgba(20,27,38,0.8)_100%)]" aria-hidden />
        <div aria-hidden>
          {TAGS.map((t) => (
            <span key={t.plate} className={t.back ? 'ph-tag ph-back' : 'ph-tag'} style={{ top: t.lane, '--time': t.time, '--wait': t.wait, '--rest': t.rest, '--dot': t.dot } as CSSProperties}>
              <i />
              {t.plate}
              <small>{t.note}</small>
            </span>
          ))}
        </div>
        <div className="relative mx-auto flex h-full max-w-[1180px] flex-col justify-between px-6 py-6">
          <h2 id="live-heading" className="text-[clamp(22px,3vw,32px)] font-semibold leading-[1.1]">
            See every vehicle, live
          </h2>
          <p className="max-w-[58ch] text-[16px] leading-snug text-[#dfe4ea]">
            Any vehicle with a GPS tracker, or a driver with a phone, shows on one map: where it is, how fast it is going and when it will reach.
          </p>
        </div>
      </section>

      <main>
        <div id="what-viking-does" className="bg-ink">
          <Highway />
        </div>
        <section aria-labelledby="what-heading" className="mx-auto max-w-[1180px] px-6 py-16 lg:py-20">
          <h2 id="what-heading" className="text-[clamp(26px,3.4vw,38px)] font-semibold leading-[1.1] tracking-[-0.01em]">
            What Viking does, lane by lane
          </h2>
          <ul className="mt-10">
            {LANES.map((lane) => (
              <li key={lane.name} className="grid gap-x-10 gap-y-3 border-t-2 border-dashed border-rule py-7 md:grid-cols-[230px_1fr]">
                <div>
                  <p className="flex items-center gap-3 font-plate text-[26px] font-bold leading-none">
                    <span className="inline-block h-[14px] w-[34px] rounded-[2px]" style={{ background: lane.colour }} aria-hidden />
                    {lane.name}
                  </p>
                  <p className="mt-3 text-[16px] leading-snug text-ink-soft">{lane.line}</p>
                </div>
                <ul className="grid gap-x-10 gap-y-2 text-[16px] leading-snug sm:grid-cols-2">
                  {lane.does.map((d) => (
                    <li key={d} className="border-l-[3px] border-rule pl-3">
                      {d}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>

        <section id="pricing" aria-labelledby="pricing-heading" className="bg-surface">
          <div className="mx-auto max-w-[1180px] px-6 py-16 lg:py-20">
            <h2 id="pricing-heading" className="text-[clamp(26px,3.4vw,38px)] font-semibold leading-[1.1] tracking-[-0.01em]">
              Three plans, priced per truck
            </h2>
            <p className="mt-3 max-w-[62ch] text-[17px] leading-relaxed text-ink-soft">
              Pay for the trucks you run. Driver logins, trips and invoices are not counted or capped.
            </p>

            <div className="mt-10 grid gap-y-10 md:grid-cols-3">
              {STANDARD_PLANS.map((p, i) => (
                <div key={p.name} className={`flex flex-col md:px-8 ${i === 0 ? 'md:pl-0' : 'md:border-l-2 md:border-dashed md:border-rule'} ${i === 2 ? 'md:pr-0' : ''}`}>
                  <h3 className="font-plate text-[26px] font-bold leading-none">{p.name}</h3>
                  <p className="mt-2 text-[15px] text-muted">
                    {p.aim}. For {p.forWhom.toLowerCase()}.
                  </p>
                  <p className="mt-5 font-plate text-[46px] font-bold leading-none tabular-nums">{rupees(p.perTruckMonthly)}</p>
                  <p className="mt-1 text-[15px] text-ink-soft">a truck, each month</p>
                  <ul className="mt-6 flex flex-col gap-2 text-[16px] leading-snug">
                    {p.headline.map((h) => (
                      <li key={h} className={`border-l-[3px] pl-3 ${i === 2 ? 'border-route' : 'border-rule'}`}>
                        {h}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <div className="mt-12 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left text-[16px]">
                <caption className="sr-only">Commercial terms for each plan</caption>
                <thead>
                  <tr className="border-b-2 border-ink text-[15px]">
                    <th scope="col" className="py-2 pr-4 font-semibold">Terms</th>
                    {STANDARD_PLANS.map((p) => (
                      <th key={p.name} scope="col" className="py-2 pr-4 font-plate text-[18px] font-bold">
                        {p.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {(
                    [
                      ['Each truck, paid monthly', (p) => rupees(p.perTruckMonthly)],
                      ['Each truck, paid yearly (one month free)', (p) => rupees(p.perTruckAnnual)],
                      ['One-time implementation', (p) => rupees(p.onboardingFee)],
                      ['Smallest subscription', (p) => `${p.minTrucks} trucks`],
                      ['Support', (p) => p.support],
                      ['Business reviews', (p) => p.reviews],
                    ] as Array<[string, (p: (typeof STANDARD_PLANS)[number]) => string]>
                  ).map(([label, value]) => (
                    <tr key={label} className="border-b border-rule">
                      <th scope="row" className="py-2.5 pr-4 font-normal text-ink-soft">{label}</th>
                      {STANDARD_PLANS.map((p) => (
                        <td key={p.name} className="py-2.5 pr-4 font-medium">
                          {value(p)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <details className="mt-10">
              <summary className="cursor-pointer text-[17px] font-semibold text-route underline underline-offset-4">Compare every feature</summary>
              <div className="mt-6 overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-left text-[15px]">
                  <caption className="sr-only">Which plan includes each feature</caption>
                  <thead>
                    <tr className="border-b-2 border-ink">
                      <th scope="col" className="py-2 pr-4 font-semibold">Feature</th>
                      {STANDARD_PLANS.map((p) => (
                        <th key={p.name} scope="col" className="w-[120px] py-2 text-center font-plate text-[17px] font-bold">
                          {p.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  {PLAN_COMPARISON.map((g) => (
                    <tbody key={g.group}>
                      <tr>
                        <th scope="colgroup" colSpan={4} className="bg-paper px-2 py-2 font-plate text-[17px] font-bold">
                          {g.group}
                        </th>
                      </tr>
                      {g.rows.map(([feature, from]) => (
                        <tr key={feature} className="border-b border-rule-soft">
                          <th scope="row" className="py-2 pr-4 font-normal">{feature}</th>
                          {STANDARD_PLANS.map((p, i) => (
                            <td key={p.name} className="py-2 text-center">
                              {i >= TIER[from] ? <span className="font-bold text-route" aria-label="Included">✓</span> : <span className="text-muted" aria-label="Not included">–</span>}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  ))}
                </table>
              </div>
            </details>

            <ul className="mt-8 flex max-w-[80ch] flex-col gap-1.5 text-[14px] leading-relaxed text-muted">
              <li>Prices are before GST. Hardware, SIM cards and WhatsApp message charges are billed separately.</li>
              <li>GPS and WhatsApp need a compatible connected service. Tally works by importing files, not live sync.</li>
              <li>Contribution is freight revenue less the direct trip costs recorded in Viking. It is not net profit.</li>
              <li>The AI assistant answers how-to questions about Viking from its Help guide.</li>
            </ul>
            <p className="mt-6 text-[17px]">
              To see Viking on your own fleet, write to{' '}
              <a href="mailto:viking@xolnet.in?subject=Viking%20demonstration" className="font-semibold text-route underline underline-offset-4">
                viking@xolnet.in
              </a>
              .
            </p>
          </div>
        </section>

        <section aria-labelledby="vehicles-heading" className="bg-ink py-14 text-white">
          <div className="mx-auto max-w-[1180px] px-6">
            <h2 id="vehicles-heading" className="text-[clamp(24px,3vw,32px)] font-semibold leading-[1.1]">
              Whatever you put on the road
            </h2>
            <p className="mt-3 max-w-[60ch] text-[16px] leading-relaxed text-[#c3cad4]">Trucks, tippers, vans and cars, your own or run for their owners. Each one gets its documents, trips, costs and place on the map.</p>
          </div>
          <div className="ph-strip-wrap mt-8 overflow-hidden">
            <ul className="ph-strip">
              {[...VEHICLES, ...VEHICLES].map((v, i) => (
                <li key={i} className="mr-4 w-[280px] shrink-0 sm:w-[360px]" aria-hidden={i >= VEHICLES.length}>
                  <img src={v.src} alt={i < VEHICLES.length ? v.alt : ''} loading="lazy" width={720} height={480} className="aspect-[3/2] w-full rounded-[6px] object-cover" />
                  <p className="mt-2 font-plate text-[18px] font-bold">{v.label}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="who-heading" className="bg-surface">
          <div className="mx-auto max-w-[1180px] px-6 py-16">
            <h2 id="who-heading" className="text-[clamp(24px,3vw,32px)] font-semibold leading-[1.1]">
              Three kinds of people use it
            </h2>
            <dl className="mt-8 grid gap-8 md:grid-cols-3">
              {FOR.map(([who, what]) => (
                <div key={who}>
                  <dt className="font-plate text-[21px] font-bold">{who}</dt>
                  <dd className="mt-2 max-w-[38ch] text-[16px] leading-relaxed text-ink-soft">{what}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-10 max-w-[70ch] text-[15px] text-muted">
              Each company’s records are kept apart from every other company’s, in data centres in India. Admins and accountants sign in with a second step.
            </p>
          </div>
        </section>
      </main>

      <footer className="bg-ink text-[#c3cad4]">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-4 px-6 py-8 text-[14px]">
          <p>
            <span className="font-plate text-[18px] font-bold text-white">Viking</span> by Xolnet Technologies Private Limited, Sambalpur, Odisha
          </p>
          <p className="flex gap-5">
            <a href="mailto:viking@xolnet.in" className="hover:text-white">
              viking@xolnet.in
            </a>
            <a href="/privacy" className="hover:text-white">
              Privacy policy
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
