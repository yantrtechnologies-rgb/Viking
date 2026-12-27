import type { ReactNode } from 'react';
import { Highway } from '../components/Highway';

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

const FOR: Array<[string, string]> = [
  ['Transport companies', 'The office runs trips, billing and the fleet from one screen, with each person seeing what their role allows.'],
  ['Fleet owners', 'Owners who hand their trucks to a transport company see their own trucks, trips and settlements, and nothing else.'],
  ['Drivers and helpers', 'A phone app in plain language. It keeps working where there is no signal and catches up later.'],
];

/**
 * The page a visitor sees before signing in: what Viking is, over a highway of trucks, with
 * the sign-in beside it. `children` is the sign-in itself.
 */
export function Landing({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-paper">
      <div className="relative overflow-hidden bg-ink text-white lg:min-h-[max(780px,100dvh)]">
        {/* On a wide screen the highway is the backdrop of the first view; on a phone it follows the sign-in. */}
        <div className="absolute inset-x-0 bottom-0 hidden h-[60%] lg:block">
          <Highway fill />
        </div>

        <header className="relative z-10 mx-auto flex max-w-[1180px] items-center justify-between px-6 py-5">
          <p className="font-plate text-[26px] font-bold tracking-[0.02em]">Viking</p>
          <nav aria-label="On this page" className="flex items-center gap-6 text-[15px]">
            <a href="#what-viking-does" className="hidden text-[#c3cad4] hover:text-white sm:inline">
              What it does
            </a>
            <a href="/driver" className="hidden text-[#c3cad4] hover:text-white sm:inline">
              Driver app
            </a>
            <a href="#sign-in" className="rounded-md border border-white/25 px-3 py-1.5 hover:bg-white/10 lg:hidden">
              Sign in
            </a>
          </nav>
        </header>

        <div className="relative z-10 mx-auto grid max-w-[1180px] gap-10 px-6 pb-10 pt-6 lg:grid-cols-[1fr_400px] lg:items-start lg:pt-10">
          <div className="max-w-[34rem]">
            <h1 className="text-[clamp(34px,5.2vw,58px)] font-semibold leading-[1.04] tracking-[-0.015em]">Every truck, trip and rupee, on one road.</h1>
            <p className="mt-5 max-w-[46ch] text-[18px] leading-relaxed text-[#c3cad4]">
              Viking runs a transport business from the first booking to the last payment: trips, live tracking, billing and the fleet, for your own trucks and the ones you run for their owners.
            </p>
          </div>
          <section id="sign-in" aria-label="Sign in" className="rounded-[10px] bg-surface p-6 text-ink shadow-[0_18px_50px_rgba(0,0,0,0.35)] sm:p-7">
            {children}
          </section>
        </div>

        <div className="lg:hidden">
          <Highway />
        </div>
      </div>

      <main>
        <section id="what-viking-does" aria-labelledby="what-heading" className="mx-auto max-w-[1180px] px-6 py-16 lg:py-20">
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
