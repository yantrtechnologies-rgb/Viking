import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  IDENTIFIER_TYPES,
  PROVIDER_CATALOGUE,
  SPEED_UNITS,
  TELEMETRY_FIELDS,
  TELEMETRY_FIELD_LABEL,
  TIME_FORMATS,
  type ConnectionState,
  type FieldMapping,
} from '@viking/domain';
import { api } from '../lib/api';
import { getConfig } from '../lib/config';
import { formatDateTime } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import type { FleetOwner } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td, Plate } from '../components/ui';

interface Integration {
  id: string;
  name: string;
  provider: string;
  kind: 'PUSH_WEBHOOK' | 'PULL_API' | 'SIMULATED';
  mapping: FieldMapping;
  pullConfig: { url: string; method?: 'GET' | 'POST'; authHeader?: string; authPrefix?: string; everySeconds?: number } | null;
  fleetOwnerId: string | null;
  status: 'ACTIVE' | 'PAUSED';
  version: number;
}

interface Health {
  lastRunAt?: string;
  lastOk?: boolean;
  lastError?: string | null;
  lastStored?: number;
  lastReceived?: number;
  lastUnmatched?: string[];
  state?: ConnectionState | null;
  failures?: number;
  nextAttemptAt?: string | null;
  lastSuccessAt?: string | null;
  testRequestedAt?: string | null;
  testedAt?: string | null;
}

interface LogLine {
  at: string;
  ok: boolean;
  state: ConnectionState;
  received: number;
  matched: number;
  stored: number;
  duplicates: number;
  invalid: number;
  unmatched: number;
  error: string | null;
  test: boolean;
  dryRun: boolean;
}

const providerLabel = (key: string) => PROVIDER_CATALOGUE[key]?.label ?? key;
const INTERVALS: Array<[number, string]> = [
  [60, 'Every minute'],
  [120, 'Every 2 minutes'],
  [300, 'Every 5 minutes'],
  [600, 'Every 10 minutes'],
  [900, 'Every 15 minutes'],
  [1800, 'Every 30 minutes'],
  [3600, 'Every hour'],
];
const intervalLabel = (seconds?: number) => (INTERVALS.find(([s]) => s === (seconds ?? 60))?.[1] ?? `Every ${Math.round((seconds ?? 60) / 60)} minutes`).toLowerCase();

interface Preview {
  total: number;
  matched: number;
  positions: Array<{ identifier: string; time: string; point: { lat: number; lng: number; speed?: number }; matchedVehicle: string | null }>;
  errors: Array<{ index: number; reason: string }>;
}

const identifierLabel: Record<string, string> = { REGISTRATION: 'Registration number', CHASSIS: 'Chassis / VIN', DEVICE_ID: 'Device ID (IMEI)' };
const timeLabel: Record<string, string> = { ISO: 'Date-time text (ISO 8601)', EPOCH_SECONDS: 'Seconds since 1970', EPOCH_MILLIS: 'Milliseconds since 1970' };
const speedLabel: Record<string, string> = { KMH: 'km/h', KNOTS: 'knots', MPS: 'metres per second' };

function HealthLine({ id }: { id: string }) {
  const h = useQuery({ queryKey: ['integration-health', id], queryFn: () => api<{ health: Health | null }>(`/v1/integrations/${id}/health`), refetchInterval: 30_000 });
  const v = h.data?.health;
  const testing = Boolean(v?.testRequestedAt && (!v.testedAt || v.testedAt < v.testRequestedAt));
  if (testing) return <span className="text-[13px] text-transit">Testing now. The result appears here within a minute.</span>;
  if (!v?.lastRunAt) return <span className="text-[13px] text-muted">No data received yet</span>;
  const problem =
    v.state === 'AUTH_FAILED'
      ? 'The provider refused the key. Edit the connection and enter a new key.'
      : v.state === 'RATE_LIMITED'
        ? 'The provider says Viking is asking too often. Viking is waiting; choose a longer interval if this keeps happening.'
        : v.lastError;
  return (
    <span className="text-[13px]">
      <span className={v.lastOk ? 'text-route' : 'text-signal'}>{v.lastOk ? `${v.lastStored ?? 0} of ${v.lastReceived ?? 0} positions stored` : problem}</span>
      <span className="text-muted"> at {formatDateTime(v.lastRunAt)}</span>
      {!v.lastOk && v.nextAttemptAt ? (
        <span className="block text-muted">
          {v.failures && v.failures > 1 ? `Failed ${v.failures} times in a row. ` : ''}Next try at {formatDateTime(v.nextAttemptAt)}
          {v.lastSuccessAt ? `. Last worked at ${formatDateTime(v.lastSuccessAt)}` : ''}
        </span>
      ) : null}
      {v.lastUnmatched?.length ? <span className="block text-[#8a5a00]">Not matched to a truck: {v.lastUnmatched.slice(0, 5).join(', ')}</span> : null}
    </span>
  );
}

interface Usage {
  trucks: Array<{ vehicleId: string; registrationNo: string; lastAt: string }>;
  last24Hours: { runs: number; failed: number; received: number; stored: number };
  last14Days: { runs: number; failed: number; received: number; stored: number };
  runsAreCalls: boolean;
}

function SyncLog({ connection, onClose }: { connection: Integration; onClose: () => void }) {
  const usage = useQuery({ queryKey: ['integration-usage', connection.id], queryFn: () => api<Usage>(`/v1/integrations/${connection.id}/usage`), refetchInterval: 60_000 });
  const log = useQuery({ queryKey: ['integration-log', connection.id], queryFn: () => api<{ items: LogLine[] }>(`/v1/integrations/${connection.id}/sync-log`), refetchInterval: 30_000 });
  return (
    <Sheet open title={`History of ${connection.name}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {usage.data ? (
        <div className="mb-4 flex flex-col gap-3 border-b border-rule pb-4">
          <div>
            <p className="text-[14px] font-medium">
              {usage.data.trucks.length ? `Feeding ${usage.data.trucks.length} ${usage.data.trucks.length === 1 ? 'truck' : 'trucks'} now` : 'Not feeding any truck right now'}
            </p>
            <p className="text-[13px] text-muted">Trucks whose latest position came from this connection.</p>
            {usage.data.trucks.length ? (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {usage.data.trucks.map((t) => (
                  <li key={t.vehicleId}>
                    <Plate reg={t.registrationNo} size="sm" />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {usage.data.runsAreCalls ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-[14px]">
              <dt className="text-muted">Calls to the provider, last 24 hours</dt>
              <dd className="tabular-nums">
                {usage.data.last24Hours.runs}
                {usage.data.last24Hours.failed ? `, ${usage.data.last24Hours.failed} failed` : ''}
              </dd>
              <dt className="text-muted">Calls, last 14 days</dt>
              <dd className="tabular-nums">
                {usage.data.last14Days.runs}
                {usage.data.last14Days.failed ? `, ${usage.data.last14Days.failed} failed` : ''}
              </dd>
              <dt className="text-muted">Positions stored, last 14 days</dt>
              <dd className="tabular-nums">{usage.data.last14Days.stored}</dd>
            </dl>
          ) : (
            <p className="text-[13px] text-muted">The provider calls Viking, so Viking does not count calls for this connection.</p>
          )}
        </div>
      ) : null}
      <p className="mb-3 text-[14px] text-muted">
        {connection.kind === 'PUSH_WEBHOOK'
          ? 'The provider sends many times a minute, so only the batches with something to look at are listed: positions that matched no truck, or that could not be read.'
          : 'Each time Viking asked the provider, newest first. Kept for 14 days.'}
      </p>
      {log.isLoading ? (
        <Loading />
      ) : log.error ? (
        <ErrorNote error={log.error} />
      ) : !log.data?.items.length ? (
        <Empty title="Nothing recorded yet">The first entry appears after the next run.</Empty>
      ) : (
        <ul className="divide-y divide-rule-soft border-y border-rule">
          {log.data.items.map((l) => (
            <li key={l.at} className="py-2 text-[14px]">
              <div className="flex items-baseline justify-between gap-3">
                <span className={l.ok ? 'font-medium text-route' : 'font-medium text-signal'}>
                  {l.ok ? (l.dryRun ? 'Test passed, nothing stored' : `${l.stored} stored`) : (l.error ?? 'Failed')}
                  {l.test && !l.dryRun ? ' (test)' : ''}
                </span>
                <span className="shrink-0 tabular-nums text-muted">{formatDateTime(l.at)}</span>
              </div>
              {l.ok ? (
                <p className="text-[13px] text-muted">
                  {l.received} received, {l.matched} for your trucks
                  {l.duplicates ? `, ${l.duplicates} already had` : ''}
                  {l.unmatched ? `, ${l.unmatched} truck${l.unmatched === 1 ? '' : 's'} not recognised` : ''}
                  {l.invalid ? `, ${l.invalid} unreadable` : ''}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

export function Connections() {
  const { me } = useSession();
  const list = useQuery({ queryKey: ['integrations'], queryFn: () => api<{ items: Integration[] }>('/v1/integrations') });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Integration | null>(null);
  const [history, setHistory] = useState<Integration | null>(null);
  const status = useSave<{ id: string; status: string }>('PATCH', (b) => `/v1/integrations/${b.id}/status`, [['integrations']]);
  const test = useSave<{ id: string }>('POST', (b) => `/v1/integrations/${b.id}/test`, [['integration-health']]);
  const remove = useSave<{ id: string }>('DELETE', (b) => `/v1/integrations/${b.id}`, [['integrations']]);
  const disconnect = (i: Integration) => {
    if (window.confirm(`Disconnect ${i.name}? Viking stops collecting from it. Positions already stored are kept.`)) remove.mutate({ id: i.id });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="GPS connections"
        description={
          me.fleetOwnerId
            ? 'Connect your GPS provider or truck maker\u2019s telematics so your trucks appear on the company\u2019s live map. Only your own trucks are ever updated.'
            : 'Bring positions from any GPS source: truck makers\u2019 telematics (such as Tata Fleet Edge), GPS vendor platforms and AIS-140 gateways. Trackers that talk to Viking directly are registered on each vehicle instead.'
        }
        actions={<Button onClick={() => setAdding(true)}>Add connection</Button>}
      />
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorNote error={list.error} />
      ) : !list.data?.items.length ? (
        <Empty title="No connections yet" action={<Button onClick={() => setAdding(true)}>Add the first connection</Button>}>
          Choose your provider, tell Viking where the truck number, latitude, longitude and time are in its data, and check it against a sample before going live.
        </Empty>
      ) : (
        <Table head={['Connection', 'How data arrives', 'Last result', 'Status', '']}>
          {list.data.items.map((i) => (
            <tr key={i.id}>
              <Td className="font-medium">
                {i.name}
                <span className="block text-[13px] font-normal text-muted">{providerLabel(i.provider)}</span>
                {i.kind === 'SIMULATED' ? <span className="mt-1 inline-block rounded bg-marigold-tint px-1.5 py-0.5 text-[12px] font-medium text-[#8a5a00]">Simulated data</span> : null}
              </Td>
              <Td className="text-[14px]">
                {i.kind === 'PULL_API' ? `Viking fetches ${intervalLabel(i.pullConfig?.everySeconds)}` : i.kind === 'SIMULATED' ? 'Viking makes up positions every minute' : 'Provider sends to Viking'}
              </Td>
              <Td>
                <HealthLine id={i.id} />
              </Td>
              <Td>
                <Status value={i.status === 'ACTIVE' ? 'Active' : 'Paused'} tone={i.status === 'ACTIVE' ? 'done' : 'neutral'} />
              </Td>
              <Td className="text-right">
                <div className="flex flex-wrap justify-end gap-x-1">
                  {i.kind !== 'PUSH_WEBHOOK' ? (
                    <Button variant="ghost" busy={test.isPending && test.variables?.id === i.id} onClick={() => test.mutate({ id: i.id })}>
                      Test now
                    </Button>
                  ) : null}
                  <Button variant="ghost" onClick={() => setHistory(i)}>
                    History
                  </Button>
                  <Button variant="ghost" onClick={() => setEditing(i)}>
                    Edit
                  </Button>
                  <Button variant="ghost" busy={status.isPending && status.variables?.id === i.id} onClick={() => status.mutate({ id: i.id, status: i.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE' })}>
                    {i.status === 'ACTIVE' ? 'Pause' : 'Resume'}
                  </Button>
                  <Button variant="ghost" className="text-signal" busy={remove.isPending && remove.variables?.id === i.id} onClick={() => disconnect(i)}>
                    Disconnect
                  </Button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      <ErrorNote error={status.error ?? test.error ?? remove.error} />
      {adding ? <ConnectionForm onClose={() => setAdding(false)} /> : null}
      {editing ? <ConnectionForm existing={editing} onClose={() => setEditing(null)} /> : null}
      {history ? <SyncLog connection={history} onClose={() => setHistory(null)} /> : null}
    </div>
  );
}

function ConnectionForm({ existing, onClose }: { existing?: Integration; onClose: () => void }) {
  const { me, can } = useSession();
  const owners = useQuery({ queryKey: ['fleet-owners'], queryFn: () => api<{ items: FleetOwner[] }>('/v1/fleet-owners'), enabled: !me.fleetOwnerId && can('fleet_owner:read') });
  const [preset, setPreset] = useState(existing?.provider ?? 'TATA_FLEET_EDGE');
  // Connections made before the catalogue keep their old provider name and their own kind.
  const entry = PROVIDER_CATALOGUE[preset];
  const p = { label: entry?.label ?? preset, help: entry?.help ?? '', kind: existing?.kind ?? entry?.kind ?? 'PUSH_WEBHOOK', mapping: { identifierType: entry?.matchBy ?? 'REGISTRATION' } as Partial<FieldMapping> };
  const [name, setName] = useState(existing?.name ?? p.label.split(' (')[0] ?? '');
  const [fleetOwnerId, setFleetOwnerId] = useState('');
  const [url, setUrl] = useState(existing?.pullConfig?.url ?? '');
  const [method, setMethod] = useState<'GET' | 'POST'>(existing?.pullConfig?.method ?? 'GET');
  const [authHeader, setAuthHeader] = useState(existing?.pullConfig?.authHeader ?? 'Authorization');
  const [authPrefix, setAuthPrefix] = useState(existing?.pullConfig?.authPrefix ?? 'Bearer ');
  const [everySeconds, setEverySeconds] = useState(existing?.pullConfig?.everySeconds ?? 60);
  const [secret, setSecret] = useState('');
  const [m, setM] = useState<FieldMapping>({
    itemsPath: '',
    identifierPath: '',
    identifierType: 'REGISTRATION',
    latPath: '',
    lngPath: '',
    timePath: '',
    timeFormat: 'ISO',
    speedUnit: 'KMH',
    ...p.mapping,
    ...(existing?.mapping ?? {}),
  });
  const [sample, setSample] = useState('');
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ integration: Integration; token: string | null } | null>(null);
  const setField = (k: keyof FieldMapping, v: string) => setM((x) => ({ ...x, [k]: v || (k.endsWith('Path') && k !== 'itemsPath' && !['identifierPath', 'latPath', 'lngPath', 'timePath'].includes(k) ? undefined : v) }));

  const preview = useMutation({
    mutationFn: (body: object) => api<Preview>('/v1/integrations/preview', { method: 'POST', body }),
  });
  const save = useSave<object, { integration: Integration; token: string | null }>('POST', '/v1/integrations', [['integrations']], setCreated);
  const update = useSave<object>('PUT', `/v1/integrations/${existing?.id}`, [['integrations'], ['integration-health']], onClose);
  const busy = save.isPending || update.isPending;
  const errors = existing ? update.errors : save.errors;

  const runPreview = () => {
    setSampleError(null);
    try {
      preview.mutate({ mapping: m, sample: JSON.parse(sample) });
    } catch {
      setSampleError('The sample is not valid JSON. Paste one response from the provider exactly as it comes.');
    }
  };

  const pull = { url, method, authHeader, authPrefix, everySeconds };
  const submit = () =>
    existing
      ? update.mutate({
          name,
          version: existing.version,
          ...(p.kind !== 'SIMULATED' ? { mapping: m } : {}),
          ...(p.kind === 'PULL_API' ? { pull, ...(secret ? { secret } : {}) } : {}),
        })
      : save.mutate({
          name,
          provider: preset,
          kind: p.kind,
          ...(p.kind !== 'SIMULATED' ? { mapping: m } : {}),
          ...(fleetOwnerId ? { fleetOwnerId } : {}),
          ...(p.kind === 'PULL_API' ? { pull, secret } : {}),
        });

  const pathInput = (label: string, key: keyof FieldMapping, hint?: string, required = false) => (
    <Field label={label} hint={hint} error={errors[`mapping.${key}`]}>
      {(id, d) => (
        <Input id={id} aria-describedby={d} value={(m[key] as string | undefined) ?? ''} onChange={(e) => setField(key, e.target.value)} required={required} placeholder="for example location.latitude" />
      )}
    </Field>
  );

  if (created) {
    const hookUrl = `${getConfig().apiUrl}/gps/hooks/${created.integration.id}`;
    return (
      <Sheet open title="Connection added" onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        {created.token ? (
          <div className="flex flex-col gap-3">
            <p className="border-l-[3px] border-marigold bg-marigold-tint px-3 py-2 text-[14px]">
              Copy these now. The token is shown only once. In your provider&apos;s settings, have it send each position as JSON to this address.
            </p>
            {[
              ['Address (POST)', `${hookUrl}?token=${created.token}`],
              ['Or send the token in a header', `x-viking-token: ${created.token}`],
              ['Or sign each call (the token is then never sent)', 'x-viking-timestamp: <seconds since 1970>, x-viking-signature: <hex HMAC-SHA256 of "timestamp.body", keyed with the SHA-256 hex of the token>'],
            ].map(([k, v]) => (
              <div key={k}>
                <p className="text-[13px] text-muted">{k}</p>
                <div className="flex items-start gap-2">
                  <code className="block flex-1 break-all rounded border border-rule bg-paper px-2 py-1.5 text-[13px]">{v}</code>
                  <Button variant="ghost" className="h-8 px-2 text-[13px]" onClick={() => navigator.clipboard?.writeText(v!)}>
                    Copy
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : created.integration.kind === 'SIMULATED' ? (
          <p className="bg-marigold-tint px-3 py-2 text-[15px]">
            Within two minutes, trucks with no real tracker reporting start to move on the live map. These positions are made up and are marked as simulated. Disconnect this when a real provider is connected.
          </p>
        ) : (
          <p className="bg-route-tint px-3 py-2 text-[15px] text-route">
            Viking will fetch positions from {created.integration.pullConfig?.url} {intervalLabel(created.integration.pullConfig?.everySeconds)}. The result appears in the list within two minutes.
          </p>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet
      open
      title={existing ? `Edit ${existing.name}` : 'Add GPS connection'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={busy} onClick={submit}>
            {existing ? 'Save changes' : 'Add connection'}
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {existing ? (
          <p className="text-[15px]">
            <span className="text-muted">Provider: </span>
            {p.label}
          </p>
        ) : (
          <Field label="Provider">
            {(id) => (
              <Select
                id={id}
                value={preset}
                onChange={(e) => {
                  const next = PROVIDER_CATALOGUE[e.target.value]!;
                  setPreset(e.target.value);
                  setName(next.label.split(' (')[0] ?? '');
                  setM((x) => ({ ...x, identifierType: next.matchBy ?? 'REGISTRATION' }));
                }}
              >
                {Object.entries(PROVIDER_CATALOGUE).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        {p.help ? <p className="-mt-2 text-[14px] text-muted">{p.help}</p> : null}
        {entry ? (
          <div className="-mt-1 rounded-md border border-rule bg-surface px-3 py-2 text-[14px]">
            {entry.access === 'NEEDS_PROVIDER_ACCESS' ? (
              <p className="mb-1.5 border-l-[3px] border-marigold pl-2 text-[#8a5a00]">Needs API access from the provider before it can be connected.</p>
            ) : null}
            <p>
              <span className="text-muted">{entry.adapter === 'SIMULATED' ? 'Viking reads: ' : 'Viking can read, when the provider sends it and you map the field: '}</span>
              {entry.supplies.map((f) => TELEMETRY_FIELD_LABEL[f]).join(', ')}
            </p>
            <p className="mt-0.5">
              <span className="text-muted">Not available through this connection: </span>
              {TELEMETRY_FIELDS.filter((f) => !entry.supplies.includes(f)).map((f) => TELEMETRY_FIELD_LABEL[f]).join(', ')}
            </p>
          </div>
        ) : null}
        <Field label="Name" error={errors['name']}>
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required />}
        </Field>
        {!existing && !me.fleetOwnerId && owners.data?.items.length ? (
          <Field label="Whose trucks" hint="Limit this connection to one fleet owner's trucks, or leave it for the whole company.">
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={fleetOwnerId} onChange={(e) => setFleetOwnerId(e.target.value)}>
                <option value="">All company trucks</option>
                {owners.data.items.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}

        {p.kind === 'PULL_API' ? (
          <fieldset className="flex flex-col gap-3 border-l-[3px] border-rule pl-4">
            <legend className="mb-1 text-[16px] font-semibold">Provider API</legend>
            <Field label="Live locations address" hint="The https address that returns your trucks' current positions." error={errors['pull.url'] ?? errors['pull']}>
              {(id, d) => <Input id={id} aria-describedby={d} type="url" value={url} onChange={(e) => setUrl(e.target.value)} required placeholder="https://" />}
            </Field>
            <div className="grid grid-cols-[100px_1fr_110px] gap-2">
              <Field label="Method">
                {(id) => (
                  <Select id={id} value={method} onChange={(e) => setMethod(e.target.value as 'GET' | 'POST')}>
                    <option>GET</option>
                    <option>POST</option>
                  </Select>
                )}
              </Field>
              <Field label="Key header">{(id) => <Input id={id} value={authHeader} onChange={(e) => setAuthHeader(e.target.value)} />}</Field>
              <Field label="Prefix">{(id) => <Input id={id} value={authPrefix} onChange={(e) => setAuthPrefix(e.target.value)} />}</Field>
            </div>
            <Field
              label={existing ? 'New API key' : 'API key'}
              hint={existing ? 'Leave empty to keep the current key. A new key replaces it and cannot be read back.' : 'Encrypted before it is stored. Nobody can read it back, including administrators.'}
              error={errors['secret']}
            >
              {(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} required={!existing} />}
            </Field>
            <Field label="How often Viking asks" hint="Stay within what your provider allows. If they limit requests, choose a longer interval.">
              {(id, d) => (
                <Select id={id} aria-describedby={d} value={everySeconds} onChange={(e) => setEverySeconds(Number(e.target.value))}>
                  {INTERVALS.map(([sec, label]) => (
                    <option key={sec} value={sec}>
                      {label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </fieldset>
        ) : null}

        {p.kind === 'SIMULATED' ? (
          <p className="border-l-[3px] border-marigold bg-marigold-tint px-3 py-2 text-[14px]">
            There is nothing to set up. Viking invents a position every minute for each truck that has no real tracker reporting: the truck circles a town and parks for a quarter of every hour. Use it to try the map, alerts and trips. The positions are not real.
          </p>
        ) : (
        <>
        <fieldset className="flex flex-col gap-3 border-l-[3px] border-rule pl-4">
          <legend className="mb-1 text-[16px] font-semibold">Where the values are in the provider&apos;s data</legend>
          <p className="text-[14px] text-muted">Use dots for nested fields, for example data.vehicles or location.latitude. Your provider&apos;s documentation lists the field names.</p>
          {pathInput('List of positions', 'itemsPath', 'Leave empty if each message is a single position.')}
          <div className="grid grid-cols-2 gap-2">
            {pathInput('Truck identifier', 'identifierPath', undefined, true)}
            <Field label="Identifier is the">
              {(id) => (
                <Select id={id} value={m.identifierType} onChange={(e) => setM((x) => ({ ...x, identifierType: e.target.value as FieldMapping['identifierType'] }))}>
                  {IDENTIFIER_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {identifierLabel[t]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {pathInput('Latitude', 'latPath', undefined, true)}
            {pathInput('Longitude', 'lngPath', undefined, true)}
            {pathInput('Time of the fix', 'timePath', undefined, true)}
            <Field label="Time is given as">
              {(id) => (
                <Select id={id} value={m.timeFormat} onChange={(e) => setM((x) => ({ ...x, timeFormat: e.target.value as FieldMapping['timeFormat'] }))}>
                  {TIME_FORMATS.map((t) => (
                    <option key={t} value={t}>
                      {timeLabel[t]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {pathInput('Speed (optional)', 'speedPath')}
            <Field label="Speed unit">
              {(id) => (
                <Select id={id} value={m.speedUnit} onChange={(e) => setM((x) => ({ ...x, speedUnit: e.target.value as FieldMapping['speedUnit'] }))}>
                  {SPEED_UNITS.map((t) => (
                    <option key={t} value={t}>
                      {speedLabel[t]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {pathInput('Heading (optional)', 'headingPath')}
            {pathInput('Ignition (optional)', 'ignitionPath')}
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-3 border-l-[3px] border-rule pl-4">
          <legend className="mb-1 text-[16px] font-semibold">Vehicle data, if the provider sends it</legend>
          <p className="text-[14px] text-muted">All optional. Fill in only the fields your provider really supplies; anything left empty is shown in Viking as not supplied, never as zero.</p>
          <div className="grid grid-cols-2 gap-2">
            {pathInput('Odometer', 'odometerPath')}
            <Field label="Odometer is in">
              {(id) => (
                <Select id={id} value={m.odometerUnit ?? 'KM'} onChange={(e) => setM((x) => ({ ...x, odometerUnit: e.target.value as 'KM' | 'M' }))}>
                  <option value="KM">kilometres</option>
                  <option value="M">metres</option>
                </Select>
              )}
            </Field>
            {pathInput('Fuel level, % of tank', 'fuelLevelPath')}
            {pathInput('Fuel in tank, litres', 'fuelLitresPath')}
            {pathInput('Engine speed, rpm', 'rpmPath')}
            {pathInput('Engine temperature, °C', 'engineTempPath')}
            {pathInput('Battery voltage', 'batteryVoltsPath')}
            {pathInput('Engine hours', 'engineHoursPath')}
          </div>
        </fieldset>

        {p.kind === 'PUSH_WEBHOOK' ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[16px] font-semibold">Signed calls</legend>
            <label className="flex items-start gap-2 text-[15px]">
              <input type="checkbox" className="mt-1" checked={Boolean(m.signedOnly)} onChange={(e) => setM((x) => ({ ...x, signedOnly: e.target.checked || undefined }))} />
              <span>
                Accept signed calls only
                <span className="block text-[13px] text-muted">
                  Tick this only if your provider can sign each call. A signed call cannot be copied and sent again later. Unsigned calls with the token are then refused. How to sign is in Help, under GPS connections.
                </span>
              </span>
            </label>
          </fieldset>
        ) : null}

        <fieldset className="flex flex-col gap-3 border-l-[3px] border-marigold pl-4">
          <legend className="mb-1 text-[16px] font-semibold">Check with a sample</legend>
          <Field label="Sample from the provider" hint="Paste one response or message. It is only used for this check and is not stored.">
            {(id, d) => (
              <textarea
                id={id}
                aria-describedby={d}
                rows={6}
                value={sample}
                onChange={(e) => setSample(e.target.value)}
                className="w-full rounded-md border border-rule bg-surface px-3 py-2 font-mono text-[13px] focus:border-route focus:outline-none focus:ring-2 focus:ring-route/15"
              />
            )}
          </Field>
          <Button type="button" variant="secondary" className="self-start" busy={preview.isPending} disabled={!sample.trim()} onClick={runPreview}>
            Check mapping
          </Button>
          {sampleError ? <ErrorNote error={new Error(sampleError)} /> : null}
          <ErrorNote error={preview.error} />
          {preview.data ? (
            <div className="flex flex-col gap-2">
              <p className="text-[15px]">
                Read {preview.data.total} position{preview.data.total === 1 ? '' : 's'}; {preview.data.matched} matched a truck.
              </p>
              {preview.data.positions.length ? (
                <ul className="divide-y divide-rule-soft border-y border-rule text-[14px]">
                  {preview.data.positions.slice(0, 8).map((x, i) => (
                    <li key={i} className="flex justify-between gap-3 py-1.5">
                      <span>
                        {x.identifier}{' '}
                        {x.matchedVehicle ? <span className="text-route">matched</span> : <span className="text-[#8a5a00]">no matching truck</span>}
                      </span>
                      <span className="tabular-nums text-muted">
                        {x.point.lat.toFixed(4)}, {x.point.lng.toFixed(4)}, {formatDateTime(x.time)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {preview.data.errors.map((e) => (
                <p key={e.index} className="text-[13px] text-signal">
                  Item {e.index + 1}: {e.reason}
                </p>
              ))}
            </div>
          ) : null}
        </fieldset>
        </>
        )}
        <ErrorNote error={save.error ?? update.error} />
      </form>
    </Sheet>
  );
}
