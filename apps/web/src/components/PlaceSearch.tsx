import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Input, cn } from './ui';

export interface PickedPlace {
  name: string;
  address: string | null;
  /** [longitude, latitude] */
  position: [number, number];
}
interface Suggestion {
  key: string;
  title: string;
  address: string | null;
  /** Saved places carry their position; searched ones are looked up when picked. */
  position?: [number, number];
  placeId?: string;
  saved?: boolean;
}

/**
 * Type a place name and pick it from the list: the company's own places (depots, customer
 * sites) first, then matches from the map's place search. Nobody needs to know coordinates.
 */
export function PlaceSearch({
  id,
  value,
  onPick,
  saved = [],
  placeholder = 'Type a town, factory, port or address',
  describedBy,
}: {
  id?: string;
  value: PickedPlace | null;
  onPick: (p: PickedPlace | null) => void;
  saved?: PickedPlace[];
  placeholder?: string;
  describedBy?: string;
}) {
  const listId = useId();
  const [text, setText] = useState(value?.name ?? '');
  const [items, setItems] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => setText(value?.name ?? ''), [value?.name]);

  useEffect(() => {
    const q = text.trim();
    if (!open || q.length < 2 || q === value?.name) {
      setItems([]);
      return;
    }
    const mine = saved
      .filter((s) => s.name.toLowerCase().includes(q.toLowerCase()))
      .slice(0, 4)
      .map((s, i) => ({ key: `saved-${i}`, title: s.name, address: s.address ?? 'Your saved place', position: s.position, saved: true }));
    setItems(mine);
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      setError(null);
      try {
        const res = await api<{ items: Array<{ id: string; title: string; address: string | null }> }>('/v1/geo/places/suggest', { method: 'POST', body: { text: q } });
        if (n !== seq.current) return;
        setItems([...mine, ...res.items.map((r) => ({ key: r.id, title: r.title, address: r.address, placeId: r.id }))]);
        setActive(0);
      } catch (e) {
        if (n === seq.current) setError(e instanceof Error ? e.message : 'Place search is not available right now.');
      } finally {
        if (n === seq.current) setBusy(false);
      }
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, open]);

  const pick = async (s: Suggestion) => {
    setOpen(false);
    setText(s.title);
    if (s.position) return onPick({ name: s.title, address: s.saved ? null : s.address, position: s.position });
    try {
      setBusy(true);
      const p = await api<{ name: string; address: string | null; position: [number, number] }>(`/v1/geo/places/${encodeURIComponent(s.placeId!)}`);
      onPick({ name: s.title || p.name, address: p.address, position: p.position });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not find that place.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative">
      <Input
        id={id}
        role="combobox"
        aria-expanded={open && items.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-describedby={describedBy}
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          if (value) onPick(null);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!items.length) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(items.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter' && open) {
            e.preventDefault();
            void pick(items[active]!);
          } else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {busy ? <span className="pointer-events-none absolute right-3 top-2.5 text-[13px] text-muted">Searching…</span> : null}
      {open && items.length > 0 ? (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto border border-rule bg-surface shadow-[0_6px_20px_rgb(28_37_51/0.12)]">
          {items.map((s, i) => (
            <li
              key={s.key}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                void pick(s);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn('cursor-pointer px-3 py-2', i === active && 'bg-paper')}
            >
              <span className="block text-[15px] font-medium">{s.title}</span>
              <span className="block text-[13px] text-muted">{s.saved ? `Your place${s.address && s.address !== 'Your saved place' ? `, ${s.address}` : ''}` : s.address}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="mt-1 text-[13px] text-signal">{error}</p> : null}
    </div>
  );
}
