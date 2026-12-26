import { ArrowUpRight, Printer, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { guideFor, type GuideSection, type GuideTopic } from '../guide';
import { useSession } from '../lib/session';
import { Button, Empty, Input, PageHeader } from '../components/ui';

/** Everything a person could be looking for in a topic, lower-cased once. */
function searchText(t: GuideTopic): string {
  return [
    t.title,
    t.where,
    t.who,
    ...t.purpose,
    ...(t.setup?.settings.flatMap((s) => [s.name, s.meaning]) ?? []),
    ...t.tasks.flatMap((k) => [k.title, ...k.steps, k.note]),
    ...(t.goodToKnow ?? []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function Topic({ topic, canOpen }: { topic: GuideTopic; canOpen: boolean }) {
  return (
    <article id={topic.id} className="scroll-mt-6 border-t border-rule pt-7 print:break-inside-auto">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="text-[21px] font-semibold text-ink">{topic.title}</h3>
        {topic.path && canOpen ? (
          <Link to={topic.path} className="inline-flex items-center gap-1 text-[14px] font-medium text-route hover:underline print:hidden">
            Open this page <ArrowUpRight size={15} aria-hidden />
          </Link>
        ) : null}
      </div>
      <p className="mt-1 text-[14px] text-muted">
        {topic.where ? <>In the menu: {topic.where}. </> : null}
        Used by: {topic.who}
      </p>

      <div className="mt-4 max-w-[68ch] space-y-3 text-[15.5px] leading-[1.6] text-ink-soft">
        {topic.purpose.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>

      {topic.images?.map((img) => (
        <figure key={img.file} className="mt-5">
          <a href={`/guide/${img.file}`} target="_blank" rel="noreferrer" className="block w-fit max-w-full" title="Open the picture at full size">
            <img
              src={`/guide/${img.file}`}
              alt={img.caption}
              loading="lazy"
              className="max-h-[560px] max-w-full rounded-md border border-rule bg-surface"
            />
          </a>
          <figcaption className="mt-2 max-w-[68ch] text-[13.5px] text-muted">{img.caption}</figcaption>
        </figure>
      ))}

      {topic.setup ? (
        <section className="mt-6">
          <h4 className="text-[16px] font-semibold text-ink">How it can be set up</h4>
          {topic.setup.intro ? <p className="mt-1 max-w-[68ch] text-[15px] leading-[1.6] text-ink-soft">{topic.setup.intro}</p> : null}
          <dl className="mt-3 max-w-[820px] divide-y divide-rule-soft rounded-md border border-rule bg-surface">
            {topic.setup.settings.map((s, i) => (
              <div key={i} className="grid gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-[200px_1fr]">
                <dt className="text-[14.5px] font-medium text-ink">{s.name}</dt>
                <dd className="text-[14.5px] leading-[1.55] text-ink-soft">{s.meaning}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {topic.tasks.length > 0 ? (
        <section className="mt-6">
          <h4 className="text-[16px] font-semibold text-ink">How to</h4>
          <div className="mt-2 space-y-5">
            {topic.tasks.map((task, i) => (
              <div key={i} className="max-w-[68ch]">
                <p className="text-[15px] font-medium text-ink">{task.title}</p>
                <ol className="mt-1.5 list-decimal space-y-1 pl-6 text-[15px] leading-[1.55] text-ink-soft marker:text-muted">
                  {task.steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
                {task.note ? <p className="mt-2 border-l-[3px] border-marigold pl-3 text-[14.5px] leading-[1.55] text-ink-soft">{task.note}</p> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {topic.goodToKnow?.length ? (
        <section className="mt-6 max-w-[68ch]">
          <h4 className="text-[16px] font-semibold text-ink">Good to know</h4>
          <ul className="mt-1.5 list-disc space-y-1 pl-6 text-[15px] leading-[1.55] text-ink-soft marker:text-muted">
            {topic.goodToKnow.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}

export function Help() {
  const { me } = useSession();
  const reader = me.tenantId ? (me.fleetOwnerId ? 'vendor' : 'company') : 'platform';
  const sections = useMemo(() => guideFor(reader), [reader]);
  const [query, setQuery] = useState('');
  const { hash } = useLocation();

  const shown: GuideSection[] = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return sections;
    return sections
      .map((s) => ({ ...s, topics: s.topics.filter((t) => words.every((w) => searchText(t).includes(w))) }))
      .filter((s) => s.topics.length > 0);
  }, [sections, query]);

  // A link straight to a topic (#invoices) lands on it once the page has drawn.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);

  // The driver app and public pages have their own addresses, outside the office menu.
  const canOpen = (t: GuideTopic) =>
    !!t.path && !t.path.startsWith('/driver') && (reader === 'platform' ? t.path.startsWith('/platform') : !t.path.startsWith('/platform'));

  return (
    <div>
      <PageHeader
        title="Help"
        description={
          <>
            What each part of Viking is for, how to set it up, and how to do the everyday work in it. How your information is handled is in the{' '}
            <a href="/privacy" target="_blank" rel="noreferrer" className="text-route underline">
              privacy policy
            </a>
            .
          </>
        }
        actions={
          <Button variant="secondary" onClick={() => window.print()} className="print:hidden">
            <Printer size={16} aria-hidden /> Print or save as PDF
          </Button>
        }
      />

      <div className="mt-6 gap-10 lg:grid lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside className="print:hidden lg:sticky lg:top-6 lg:max-h-[calc(100dvh-48px)] lg:self-start lg:overflow-y-auto lg:pr-2">
          <label className="relative block">
            <span className="sr-only">Search the guide</span>
            <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the guide" className="pl-9" type="search" />
          </label>
          <nav aria-label="Guide contents" className="mt-4 hidden lg:block">
            {shown.map((s) => (
              <div key={s.id} className="mb-4">
                <a href={`#${s.id}`} className="text-[14px] font-semibold text-ink hover:underline">
                  {s.title}
                </a>
                <ul className="mt-1 space-y-0.5 border-l border-rule">
                  {s.topics.map((t) => (
                    <li key={t.id}>
                      <a href={`#${t.id}`} className="-ml-px block border-l border-transparent py-0.5 pl-3 text-[13.5px] leading-snug text-ink-soft hover:border-route hover:text-route">
                        {t.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </aside>

        <div className="mt-6 min-w-0 lg:mt-0">
          {shown.length === 0 ? (
            <Empty title="Nothing in the guide matches that">Try a shorter word, such as “invoice”, “PIN” or “geofence”.</Empty>
          ) : (
            shown.map((s) => (
              <section key={s.id} id={s.id} className="mb-14 scroll-mt-6 print:break-before-page first:print:break-before-auto">
                <h2 className="font-plate text-[28px] font-bold leading-tight text-ink">{s.title}</h2>
                <p className="mt-2 max-w-[68ch] text-[16px] leading-[1.6] text-ink-soft">{s.intro}</p>
                <div className="mt-7 space-y-10">
                  {s.topics.map((t) => (
                    <Topic key={t.id} topic={t} canOpen={canOpen(t)} />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
