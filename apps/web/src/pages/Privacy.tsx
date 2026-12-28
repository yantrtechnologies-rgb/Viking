/**
 * The privacy policy: a public page (no sign-in), linked from both sign-in screens, the Help
 * page and the app store listings. Every statement here describes what the code and the
 * infrastructure actually do; change the two together.
 */
const UPDATED = '28 December 2026';
const CONTACT = 'viking@xolnet.in';

interface Part {
  id: string;
  title: string;
  paragraphs?: string[];
  list?: Array<[string, string]>;
  after?: string[];
}

const PARTS: Part[] = [
  {
    id: 'who',
    title: 'Who this policy is from',
    paragraphs: [
      'Viking is a transport management service made and run by Xolnet Technologies Private Limited (“Xolnet Technologies”), a company in Sambalpur, Odisha, India. It is used by transport companies to run their trucks, trips, billing and staff. This policy covers the Viking website at viking.xolnet.in, the Viking Driver app for Android and iPhone, and the pages Viking shows to a transport company’s customers.',
      'Most of the information in Viking belongs to the transport company that uses it. That company decides who is added, what is recorded and how long it is needed; Xolnet Technologies stores and processes it for them. If you are a driver, helper, office user or fleet owner, your transport company is the first place to ask about your information. For the account details Xolnet Technologies itself needs to provide the service, Xolnet Technologies is responsible.',
    ],
  },
  {
    id: 'what',
    title: 'What Viking collects',
    list: [
      ['Account details', 'Your name, email address or Employee ID, phone number, the branch you work at and your role. Office users sign in with an email address and password; drivers and helpers with a company code, Employee ID and a 6-digit PIN. Passwords and PINs are stored only in a scrambled form that cannot be read back.'],
      ['Location', 'Where a truck is. This comes from GPS trackers fitted to trucks, from tracker companies the transport company has connected, and from the driver’s phone while the driver app is open during a trip. The phone’s location is also recorded once when a driver marks a trip stage, records loading or delivery, or presses SOS or Breakdown.'],
      ['Photos and documents', 'Photos a driver or office user takes or attaches: loading and delivery photos, signed proof of delivery, fuel bills and receipts.'],
      ['Work records', 'Trips, goods, fuel and expenses, attendance and leave, invoices, payments, settlements, vehicle papers, maintenance and stock. These can include the names and phone numbers of customers and of the people who receive goods.'],
      ['Activity record', 'A record of who created, changed or approved what, and when, so a company can check its own books.'],
      ['Device details', 'A random number that identifies the phone a driver signed in on, used to lock a PIN after repeated wrong attempts, and the ordinary technical details every website receives, such as the internet address and browser type, which are kept in security logs.'],
    ],
    after: [
      'Viking does not ask for your contacts, messages, microphone or files, and does not record location when the driver app is closed.',
    ],
  },
  {
    id: 'use',
    title: 'What it is used for',
    list: [
      ['Running the transport company’s work', 'Planning and tracking trips, proving loading and delivery, approving fuel and expenses, billing customers, paying fleet owners and keeping attendance.'],
      ['Safety and alerts', 'Telling the office about speeding, long stops, lost signal, a truck leaving its route or entering a marked place, and SOS or breakdown calls.'],
      ['Keeping accounts secure', 'Checking sign-ins, two-step sign-in for accounts that handle money, and investigating misuse.'],
      ['Running and fixing the service', 'Finding faults, measuring how much each company uses Viking, and support when a company asks for it.'],
    ],
    after: [
      'Viking does not sell personal information, does not show advertising, and does not use advertising or analytics trackers. Location and photos are not used for anything other than the transport company’s own operations.',
    ],
  },
  {
    id: 'sharing',
    title: 'Who can see it',
    list: [
      ['Your transport company', 'Its office users see what their role allows. A fleet owner who leases trucks to the company sees only their own trucks, the trips those trucks ran, and their own settlements.'],
      ['The company’s customers', 'Only when the company chooses to share: a tracking link shows a trip’s stage, its stops and, while goods are on the truck, where the truck is. A customer page shows that customer’s own consignments and unpaid invoices. Neither shows the driver’s phone number, freight costs or crew.'],
      ['Xolnet Technologies', 'A small number of staff can reach the systems to keep the service running. They do not look at a company’s records except to fix a problem or when the company asks.'],
      ['Amazon Web Services', 'Viking runs on Amazon Web Services in Mumbai, India. AWS stores the data, sends Viking’s emails, runs sign-in and supplies the maps, place search and route planning.'],
      ['Amazon Bedrock (the assistant)', 'If you use the Ask Viking assistant, your question, the matching pages of the Help guide and your role are sent to an AI model (Amazon Nova) run by Amazon Web Services, which writes the answer. To write it, AWS may process that text in its data centres outside India; it is not kept there. Nothing from a company’s records is sent. Viking does not store your questions or the answers; it keeps counts of how many were asked.'],
      ['Meta (WhatsApp)', 'If a company sets up WhatsApp alerts, the alert text, the truck number and the recipient’s phone number are sent through WhatsApp to the people the company named.'],
      ['Tracker companies', 'When a company connects its GPS tracker provider, Viking receives truck positions from that provider. Viking does not send your information to them.'],
      ['Accounting software', 'A company can export its invoices and payments for Tally. The file is downloaded by the company’s own user.'],
      ['When the law requires', 'Information may be given to a court, the police or a government authority when Indian law requires it.'],
    ],
  },
  {
    id: 'where',
    title: 'Where it is kept and how it is protected',
    paragraphs: [
      'Information is stored in India, in Amazon Web Services’ Mumbai data centres. It is encrypted while it travels between your phone or computer and Viking, and while it is stored. Each company’s records are kept apart from every other company’s, and the database enforces that separation itself. Photos and documents can be opened only through links that work for a short time for a signed-in user.',
      'No system is perfectly secure. If something goes wrong that affects your information, Xolnet Technologies will tell the transport company concerned, and the authorities where the law requires.',
    ],
  },
  {
    id: 'how-long',
    title: 'How long it is kept',
    list: [
      ['Truck positions', 'The detailed trail of GPS points is deleted after 90 days. The latest known position of each truck is kept while the truck is in use.'],
      ['Trips, bills, payments and the activity record', 'Kept for as long as the transport company uses Viking, because companies must keep their business and tax records for several years.'],
      ['Photos and documents', 'Kept with the trip or expense they belong to.'],
      ['Backups', 'Database backups are kept for 7 days and then deleted.'],
      ['Accounts', 'When a company switches off a login, that person can no longer sign in. Their name stays on the records they made, so the company’s history stays correct.'],
    ],
    after: [
      'When a transport company stops using Viking, it can ask for its information to be exported and deleted.',
    ],
  },
  {
    id: 'phone',
    title: 'What is stored on your phone or browser',
    paragraphs: [
      'Viking does not use advertising cookies. To keep you signed in and to work without signal, it stores a few things in the browser or app on your own device: your sign-in session, your company code and Employee ID so you need not type them again, your trips so they open without signal, and trip stages and GPS points waiting to be sent. Signing out removes the session. Clearing the app’s or the site’s data removes the rest.',
    ],
  },
  {
    id: 'permissions',
    title: 'Permissions the driver app asks for',
    list: [
      ['Location', 'Used only while the app is open, to show the office where the truck is during a trip and to record where a trip stage, loading, delivery or an emergency call happened. You can refuse; the app still works, but your trips will have no position from your phone.'],
      ['Camera and photos', 'Used when you choose to take or attach a photo of goods, a signed delivery note, a fuel bill or a receipt.'],
    ],
  },
  {
    id: 'rights',
    title: 'Your choices and rights',
    paragraphs: [
      'You can ask to see the information held about you, to have a mistake corrected, or to have information deleted when it is no longer needed. You can also withdraw a consent you gave, and you can name someone to act for you. Because the transport company controls its records, ask its administrator first; they can correct your details or switch off your login in Viking. If that does not resolve it, write to Xolnet Technologies at the address below and we will answer within 30 days.',
      'Some records cannot be deleted on request, for example trips, bills and payments that a company must keep by law, or the activity record that shows who approved what.',
      'If you are not satisfied with the answer, you may complain to the Data Protection Board of India.',
    ],
  },
  {
    id: 'delete',
    title: 'Deleting your account',
    paragraphs: [
      `To have your Viking login removed, ask your transport company’s administrator to switch it off, or write to ${CONTACT} from the email address or phone number on your account, giving your name, your company and, for drivers, your Employee ID. Your login is then closed and the details that identify you are removed, except where a record must be kept by law as described above. You do not need to keep the app installed to ask.`,
    ],
  },
  {
    id: 'children',
    title: 'Children',
    paragraphs: ['Viking is a tool for people at work. It is not meant for anyone under 18, and companies must not add children as users.'],
  },
  {
    id: 'changes',
    title: 'Changes to this policy',
    paragraphs: ['When this policy changes, the new version is published on this page with a new date. If a change affects how your information is used in an important way, transport companies are told before it takes effect.'],
  },
];

export function PrivacyPage() {
  return (
    <div className="min-h-dvh bg-paper text-ink">
      <header className="border-b border-rule bg-ink px-5 py-4 text-white print:hidden">
        <div className="mx-auto flex max-w-[760px] items-baseline justify-between">
          <a href="/" className="font-plate text-[20px] font-bold tracking-[0.02em]">
            Viking
          </a>
          <a href="/" className="text-[14px] text-[#d5dae2] hover:underline">
            Sign in
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-[760px] px-5 py-10">
        <h1 className="font-plate text-[32px] font-bold leading-tight">Privacy policy</h1>
        <p className="mt-2 text-[15px] text-muted">Last updated on {UPDATED}</p>
        <p className="mt-5 max-w-[68ch] text-[16.5px] leading-[1.65] text-ink-soft">
          This page explains what information Viking collects, why, who can see it, how long it is kept, and what you can do about it. It is
          written to be read, not to be skipped.
        </p>

        <nav aria-label="On this page" className="mt-7 rounded-md border border-rule bg-surface px-5 py-4 print:hidden">
          <ul className="grid gap-x-8 gap-y-1 text-[15px] sm:grid-cols-2">
            {PARTS.map((p) => (
              <li key={p.id}>
                <a href={`#${p.id}`} className="text-route hover:underline">
                  {p.title}
                </a>
              </li>
            ))}
            <li>
              <a href="#contact" className="text-route hover:underline">
                How to contact us
              </a>
            </li>
          </ul>
        </nav>

        {PARTS.map((p) => (
          <section key={p.id} id={p.id} className="mt-10 scroll-mt-6">
            <h2 className="text-[22px] font-semibold">{p.title}</h2>
            {p.paragraphs?.map((t, i) => (
              <p key={i} className="mt-3 max-w-[68ch] text-[16px] leading-[1.65] text-ink-soft">
                {t}
              </p>
            ))}
            {p.list ? (
              <dl className="mt-4 divide-y divide-rule-soft rounded-md border border-rule bg-surface">
                {p.list.map(([name, text]) => (
                  <div key={name} className="grid gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-[190px_1fr]">
                    <dt className="text-[15px] font-medium">{name}</dt>
                    <dd className="text-[15px] leading-[1.6] text-ink-soft">{text}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {p.after?.map((t, i) => (
              <p key={i} className="mt-4 max-w-[68ch] text-[16px] leading-[1.65] text-ink-soft">
                {t}
              </p>
            ))}
          </section>
        ))}

        <section id="contact" className="mt-10 scroll-mt-6">
          <h2 className="text-[22px] font-semibold">How to contact us</h2>
          <p className="mt-3 max-w-[68ch] text-[16px] leading-[1.65] text-ink-soft">
            Questions, requests and complaints about privacy go to our grievance officer.
          </p>
          <address className="mt-3 text-[16px] not-italic leading-[1.65] text-ink-soft">
            Amit Patel, Grievance Officer
            <br />
            Xolnet Technologies Private Limited
            <br />
            Pragati Vihar, Ainthapali
            <br />
            Sambalpur, Odisha 768004, India
          </address>
          <p className="mt-3 text-[16px]">
            Email:{' '}
            <a href={`mailto:${CONTACT}`} className="font-medium text-route underline">
              {CONTACT}
            </a>
          </p>
        </section>
      </main>
    </div>
  );
}
