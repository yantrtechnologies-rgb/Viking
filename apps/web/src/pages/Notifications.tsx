import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { useSave } from '../lib/form';
import { formatDateTime } from '../lib/format';
import { useSession } from '../lib/session';
import type { AlertKind } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

interface Recipient {
  name: string;
  phone?: string;
  email?: string;
  level: 1 | 2;
}
interface Rule {
  id: string;
  name: string;
  kinds: AlertKind[];
  recipients: Recipient[];
  escalateAfterMinutes: number | null;
  active: boolean;
}
interface RuleList {
  sender: string | null;
  connected: boolean;
  emailFrom?: string | null;
  dailyLimit: number;
  items: Rule[];
}
interface Message {
  id: string;
  recipientName: string;
  phone: string | null;
  email?: string | null;
  channel?: 'WHATSAPP' | 'EMAIL';
  level: 1 | 2;
  body: string;
  createdAt: string;
  state: 'WAITING' | 'SENT' | 'FAILED' | 'NOT_CONNECTED';
  error: string | null;
}

const KINDS: Array<{ kind: AlertKind; label: string }> = [
  { kind: 'SOS', label: 'SOS from a driver' },
  { kind: 'BREAKDOWN', label: 'Breakdown' },
  { kind: 'ROUTE_DEVIATION', label: 'Off the planned route' },
  { kind: 'OVERSPEED', label: 'Speeding' },
  { kind: 'STOPPAGE', label: 'Long stop' },
  { kind: 'NO_SIGNAL', label: 'No GPS signal' },
  { kind: 'GEOFENCE_ENTER', label: 'Arrival at a geofence' },
  { kind: 'GEOFENCE_EXIT', label: 'Departure from a geofence' },
  { kind: 'DELAYED', label: 'Late for delivery' },
  { kind: 'UNPLANNED_MOVEMENT', label: 'Driven without a trip' },
  { kind: 'FUEL_DROP', label: 'Sudden fuel drop' },
  { kind: 'POWER_CUT', label: 'Tracker lost its power feed' },
  { kind: 'IDLING', label: 'Engine running while standing' },
];
const kindLabel = (k: AlertKind) => KINDS.find((x) => x.kind === k)?.label ?? k;
const showPhone = (p: string) => p.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2');

const STATE: Record<Message['state'], { label: string; tone: 'neutral' | 'progress' | 'attention' | 'exception' | 'done' }> = {
  SENT: { label: 'Sent', tone: 'done' },
  WAITING: { label: 'Sending', tone: 'progress' },
  FAILED: { label: 'Not delivered', tone: 'exception' },
  NOT_CONNECTED: { label: 'Not sent', tone: 'attention' },
};

export function Notifications() {
  const { can, has } = useSession();
  const included = has('ALERT_MESSAGES');
  const canEdit = can('notification:write') && included;
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const rules = useQuery({ queryKey: ['notification-rules'], queryFn: () => api<RuleList>('/v1/notification-rules') });
  const log = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ items: Message[] }>('/v1/notifications'), refetchInterval: 60_000 });
  const data = rules.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="WhatsApp and email alerts"
        description="Choose who gets a WhatsApp message or an email when an alert is raised, and who is told next if nobody in the office responds."
        actions={canEdit ? <Button onClick={() => setEditing('new')}>Add a rule</Button> : undefined}
      />
      {!included ? (
        <p role="status" className="border border-rule bg-surface px-4 py-3 text-[14px]">
          Your plan does not include alert messages, so nothing is sent by WhatsApp or email. Alerts still show in the app under Tracking → Alerts. Ask Xolnet to add alert messages to your plan.
        </p>
      ) : null}
      {rules.isLoading ? (
        <Loading />
      ) : rules.error ? (
        <ErrorNote error={rules.error} />
      ) : data ? (
        <>
          {!data.connected ? (
            <p role="status" className="border border-rule bg-surface px-4 py-3 text-[14px]">
              WhatsApp is not connected yet, so no messages go out. You can set up your rules now; they start working as soon as the
              number{data.sender ? ` ${data.sender}` : ''} is registered with WhatsApp.
            </p>
          ) : (
            <p className="text-[14px] text-muted">
              Messages come from {data.sender ?? 'the Viking WhatsApp number'}. At most {data.dailyLimit} messages are sent in a day.
            </p>
          )}
          {!data.items.length ? (
            <Empty title="No rules yet" action={canEdit ? <Button onClick={() => setEditing('new')}>Add a rule</Button> : undefined}>
              Start with one rule for SOS and breakdowns, so the right people know within a minute.
            </Empty>
          ) : (
            <Table head={['Rule', 'Alerts', 'Told at once', 'If nobody responds', '']}>
              {data.items.map((r) => {
                const first = r.recipients.filter((p) => p.level === 1);
                const second = r.recipients.filter((p) => p.level === 2);
                return (
                  <tr key={r.id}>
                    <Td>
                      <div className="font-medium">{r.name}</div>
                      {!r.active ? <Status value="Switched off" tone="neutral" /> : null}
                    </Td>
                    <Td>{r.kinds.map(kindLabel).join(', ')}</Td>
                    <Td>{first.map((p) => p.name).join(', ')}</Td>
                    <Td>{second.length ? `After ${r.escalateAfterMinutes} minutes: ${second.map((p) => p.name).join(', ')}` : 'Nobody else'}</Td>
                    <Td className="text-right">
                      {canEdit ? (
                        <Button variant="secondary" onClick={() => setEditing(r)}>
                          Change
                        </Button>
                      ) : null}
                    </Td>
                  </tr>
                );
              })}
            </Table>
          )}
        </>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[18px] font-semibold">Recent messages</h2>
        {log.isLoading ? (
          <Loading />
        ) : log.error ? (
          <ErrorNote error={log.error} />
        ) : !log.data?.items.length ? (
          <p className="text-[14px] text-muted">No messages yet. Each message a rule produces is listed here with what happened to it.</p>
        ) : (
          <Table head={['When', 'To', 'Message', 'Result']}>
            {log.data.items.map((m) => (
              <tr key={m.id}>
                <Td className="whitespace-nowrap">{formatDateTime(m.createdAt)}</Td>
                <Td>
                  <div>{m.recipientName}</div>
                  <div className="text-[13px] text-muted">{m.channel === 'EMAIL' ? m.email : showPhone(m.phone ?? '')}</div>
                </Td>
                <Td>{m.body}</Td>
                <Td>
                  <Status value={STATE[m.state].label} tone={STATE[m.state].tone} />
                  {m.state === 'FAILED' && m.error ? <div className="mt-1 text-[13px] text-muted">{m.error}</div> : null}
                  {m.state === 'NOT_CONNECTED' ? <div className="mt-1 text-[13px] text-muted">{m.channel === 'EMAIL' ? 'Email is not set up' : 'WhatsApp is not connected'}</div> : null}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </section>

      {editing ? <RuleSheet rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

const blank = (level: 1 | 2): Recipient => ({ name: '', phone: '', email: '', level });

function RuleSheet({ rule, onClose }: { rule: Rule | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(rule?.name ?? '');
  const [kinds, setKinds] = useState<Set<AlertKind>>(new Set(rule?.kinds ?? ['SOS', 'BREAKDOWN']));
  const [people, setPeople] = useState<Recipient[]>(rule?.recipients.map((p) => ({ ...p, phone: p.phone ? showPhone(p.phone) : '', email: p.email ?? '' })) ?? [blank(1)]);
  const [wait, setWait] = useState(rule?.escalateAfterMinutes ? String(rule.escalateAfterMinutes) : '15');
  const [active, setActive] = useState(rule?.active ?? true);
  const save = useSave<unknown>(rule ? 'PUT' : 'POST', rule ? `/v1/notification-rules/${rule.id}` : '/v1/notification-rules', [['notification-rules']], onClose);
  const remove = useMutation({
    mutationFn: () => api(`/v1/notification-rules/${rule!.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['notification-rules'] });
      await qc.invalidateQueries({ queryKey: ['notifications'] });
      onClose();
    },
  });
  const set = (i: number, patch: Partial<Recipient>) => setPeople((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const filled = people.filter((p) => p.name.trim() || p.phone?.trim() || p.email?.trim());
  const hasSecond = filled.some((p) => p.level === 2);

  return (
    <Sheet open title={rule ? 'Change the rule' : 'Add a rule'} onClose={onClose}>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ name, kinds: [...kinds], recipients: filled, escalateAfterMinutes: hasSecond ? Number(wait) : null, active });
        }}
      >
        <Field label="Name of the rule" hint="For example: Emergencies." error={save.errors['name']}>
          {(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />}
        </Field>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[14px] font-medium">Send a message for</legend>
          {KINDS.map(({ kind, label }) => (
            <label key={kind} className="flex items-center gap-2 text-[15px]">
              <input
                type="checkbox"
                className="accent-[#1e5b3f]"
                checked={kinds.has(kind)}
                onChange={(e) =>
                  setKinds((s) => {
                    const n = new Set(s);
                    if (e.target.checked) n.add(kind);
                    else n.delete(kind);
                    return n;
                  })
                }
              />
              {label}
            </label>
          ))}
          {save.errors['kinds'] ? <p className="text-[13px] text-signal">Choose at least one kind of alert.</p> : null}
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-[14px] font-medium">Who gets the message</legend>
          <p className="text-[13px] text-muted">Give each person a WhatsApp number, an email address, or both. Add only people who have agreed to get these messages.</p>
          {people.map((p, i) => (
            <div key={i} className="grid grid-cols-1 gap-2 border border-rule p-3 sm:grid-cols-2">
              <Input aria-label={`Name of person ${i + 1}`} placeholder="Name" value={p.name} onChange={(e) => set(i, { name: e.target.value })} maxLength={80} />
              <Input aria-label={`WhatsApp number of person ${i + 1}`} placeholder="10-digit mobile number" inputMode="tel" value={p.phone ?? ''} onChange={(e) => set(i, { phone: e.target.value })} maxLength={20} />
              <Input aria-label={`Email address of person ${i + 1}`} placeholder="Email address" type="email" value={p.email ?? ''} onChange={(e) => set(i, { email: e.target.value })} maxLength={254} />
              <Select aria-label={`When person ${i + 1} is told`} value={p.level} onChange={(e) => set(i, { level: Number(e.target.value) as 1 | 2 })}>
                <option value={1}>Told at once</option>
                <option value={2}>Told only if nobody responds</option>
              </Select>
              {people.length > 1 ? (
                <Button type="button" variant="secondary" onClick={() => setPeople((list) => list.filter((_, j) => j !== i))}>
                  Remove
                </Button>
              ) : null}
            </div>
          ))}
          {save.errors['recipients'] ? <p className="text-[13px] text-signal">{save.errors['recipients']}</p> : null}
          {Object.entries(save.errors).some(([k]) => k.startsWith('recipients.')) ? <p className="text-[13px] text-signal">Check each name, 10-digit mobile number and email address. Each person needs a number or an address.</p> : null}
          {people.length < 10 ? (
            <div>
              <Button type="button" variant="secondary" onClick={() => setPeople((list) => [...list, blank(list.some((x) => x.level === 1) ? 2 : 1)])}>
                Add a person
              </Button>
            </div>
          ) : null}
        </fieldset>

        {hasSecond ? (
          <Field label="Minutes to wait before telling the second group" hint="Between 5 and 720. Acknowledging the alert stops this." error={save.errors['escalateAfterMinutes']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={5} max={720} value={wait} onChange={(e) => setWait(e.target.value)} required />}
          </Field>
        ) : null}

        <label className="flex items-center gap-2 text-[15px]">
          <input type="checkbox" className="accent-[#1e5b3f]" checked={active} onChange={(e) => setActive(e.target.checked)} />
          This rule is switched on
        </label>

        <ErrorNote error={save.error ?? remove.error} />
        <div className="flex flex-wrap justify-between gap-2">
          {rule ? (
            <Button
              type="button"
              variant="secondary"
              busy={remove.isPending}
              onClick={() => {
                if (window.confirm(`Delete the rule "${rule.name}"? Its message history goes with it.`)) remove.mutate();
              }}
            >
              Delete rule
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" busy={save.isPending}>
              Save rule
            </Button>
          </div>
        </div>
      </form>
    </Sheet>
  );
}
