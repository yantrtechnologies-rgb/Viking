import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  IDENTIFIER_TYPES,
  INTEGRATION_PRESETS,
  SPEED_UNITS,
  TIME_FORMATS,
  type FieldMapping,
} from '@viking/domain';
import { api } from '../lib/api';
import { getConfig } from '../lib/config';
import { formatDateTime } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import type { FleetOwner } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

interface Integration {
  id: string;
  name: string;
  provider: string;
  kind: 'PUSH_WEBHOOK' | 'PULL_API';
  mapping: FieldMapping;
  pullConfig: { url: string } | null;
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
}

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
  const h = useQuery({ queryKey: ['integration-health', id], queryFn: () => api<{ health: Health | null }>(`/v1/integrations/${id}/health`), refetchInterval: 60_000 });
  const v = h.data?.health;
  if (!v?.lastRunAt) return <span className="text-[13px] text-muted">No data received yet</span>;
  return (
    <span className="text-[13px]">
      <span className={v.lastOk ? 'text-route' : 'text-signal'}>{v.lastOk ? `${v.lastStored ?? 0} positions stored` : v.lastError}</span>
      <span className="text-muted"> at {formatDateTime(v.lastRunAt)}</span>
      {v.lastUnmatched?.length ? <span className="block text-[#8a5a00]">Not matched to a truck: {v.lastUnmatched.slice(0, 5).join(', ')}</span> : null}
    </span>
  );
}

export function Connections() {
  const { me } = useSession();
  const list = useQuery({ queryKey: ['integrations'], queryFn: () => api<{ items: Integration[] }>('/v1/integrations') });
  const [adding, setAdding] = useState(false);
  const status = useSave<{ id: string; status: string }>('PATCH', (b) => `/v1/integrations/${b.id}/status`, [['integrations']]);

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
                <span className="block text-[13px] font-normal text-muted">{INTEGRATION_PRESETS[i.provider]?.label ?? i.provider}</span>
              </Td>
              <Td className="text-[14px]">{i.kind === 'PULL_API' ? 'Viking fetches every minute' : 'Provider sends to Viking'}</Td>
              <Td>
                <HealthLine id={i.id} />
              </Td>
              <Td>
                <Status value={i.status === 'ACTIVE' ? 'Active' : 'Paused'} tone={i.status === 'ACTIVE' ? 'done' : 'neutral'} />
              </Td>
              <Td className="text-right">
                <Button variant="ghost" busy={status.isPending && status.variables?.id === i.id} onClick={() => status.mutate({ id: i.id, status: i.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE' })}>
                  {i.status === 'ACTIVE' ? 'Pause' : 'Resume'}
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      <ErrorNote error={status.error} />
      {adding ? <AddConnection onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function AddConnection({ onClose }: { onClose: () => void }) {
  const { me, can } = useSession();
  const owners = useQuery({ queryKey: ['fleet-owners'], queryFn: () => api<{ items: FleetOwner[] }>('/v1/fleet-owners'), enabled: !me.fleetOwnerId && can('fleet_owner:read') });
  const [preset, setPreset] = useState('TATA_FLEET_EDGE');
  const p = INTEGRATION_PRESETS[preset]!;
  const [name, setName] = useState(p.label.split(' (')[0] ?? '');
  const [fleetOwnerId, setFleetOwnerId] = useState('');
  const [url, setUrl] = useState('');
  const [method, setMethod] = useState<'GET' | 'POST'>('GET');
  const [authHeader, setAuthHeader] = useState('Authorization');
  const [authPrefix, setAuthPrefix] = useState('Bearer ');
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
  });
  const [sample, setSample] = useState('');
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ integration: Integration; token: string | null } | null>(null);
  const setField = (k: keyof FieldMapping, v: string) => setM((x) => ({ ...x, [k]: v || (k.endsWith('Path') && k !== 'itemsPath' && !['identifierPath', 'latPath', 'lngPath', 'timePath'].includes(k) ? undefined : v) }));

  const preview = useMutation({
    mutationFn: (body: object) => api<Preview>('/v1/integrations/preview', { method: 'POST', body }),
  });
  const save = useSave<object, { integration: Integration; token: string | null }>('POST', '/v1/integrations', [['integrations']], setCreated);

  const runPreview = () => {
    setSampleError(null);
    try {
      preview.mutate({ mapping: m, sample: JSON.parse(sample) });
    } catch {
      setSampleError('The sample is not valid JSON. Paste one response from the provider exactly as it comes.');
    }
  };

  const submit = () =>
    save.mutate({
      name,
      provider: preset,
      kind: p.kind,
      mapping: m,
      ...(fleetOwnerId ? { fleetOwnerId } : {}),
      ...(p.kind === 'PULL_API' ? { pull: { url, method, authHeader, authPrefix }, secret } : {}),
    });

  const pathInput = (label: string, key: keyof FieldMapping, hint?: string, required = false) => (
    <Field label={label} hint={hint} error={save.errors[`mapping.${key}`]}>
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
        ) : (
          <p className="bg-route-tint px-3 py-2 text-[15px] text-route">
            Viking will fetch positions from {created.integration.pullConfig?.url} every minute. The result appears in the list within two minutes.
          </p>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet
      open
      title="Add GPS connection"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Add connection
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Provider">
          {(id) => (
            <Select
              id={id}
              value={preset}
              onChange={(e) => {
                const next = INTEGRATION_PRESETS[e.target.value]!;
                setPreset(e.target.value);
                setName(next.label.split(' (')[0] ?? '');
                setM((x) => ({ ...x, ...next.mapping }));
              }}
            >
              {Object.entries(INTEGRATION_PRESETS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <p className="-mt-2 text-[14px] text-muted">{p.help}</p>
        <Field label="Name" error={save.errors['name']}>
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required />}
        </Field>
        {!me.fleetOwnerId && owners.data?.items.length ? (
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
            <Field label="Live locations address" hint="The https address that returns your trucks' current positions." error={save.errors['pull.url'] ?? save.errors['pull']}>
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
            <Field label="API key" hint="Encrypted before it is stored. Nobody can read it back, including administrators." error={save.errors['secret']}>
              {(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} required />}
            </Field>
          </fieldset>
        ) : null}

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
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}
