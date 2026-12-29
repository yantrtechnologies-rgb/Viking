import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { DEVICE_PROTOCOLS, type DeviceProtocol } from '@viking/domain';
import { api } from '../lib/api';
import { getConfig } from '../lib/config';
import { formatDate } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import { Button, Empty, ErrorNote, Field, Input, Select, Sheet, Status, Table, Td } from '../components/ui';

interface Device {
  id: string;
  deviceId: string;
  protocol: DeviceProtocol;
  label: string | null;
  status: 'ACTIVE' | 'RETIRED';
  createdAt: string;
  retiredAt: string | null;
}

const protocolLabel: Record<DeviceProtocol, string> = {
  OSMAND_HTTP: 'Sends HTTP (OsmAnd protocol)',
  TRACCAR_FORWARD: 'Through a Traccar server (GT06, Teltonika and other TCP trackers)',
  VIKING_JSON: 'Custom integration (Viking JSON)',
};

/** Where and how to point a tracker, shown right after registering it. */
export function SetupInstructions({ protocol, deviceId, token }: { protocol: DeviceProtocol | string; deviceId: string; token: string }) {
  const base = getConfig().apiUrl;
  const rows: Array<[string, string]> =
    protocol === 'OSMAND_HTTP'
      ? [
          ['Server URL', `${base}/gps/osmand?token=${token}`],
          ['Device identifier', deviceId],
          ['Method', 'GET or POST; the tracker adds id, lat, lon, timestamp, speed, bearing'],
        ]
      : protocol === 'TRACCAR_FORWARD'
        ? [
            ['In traccar.xml', 'forward.enable = true, forward.type = json'],
            ['forward.url', `${base}/gps/traccar?token=${token}`],
            ['Device unique id in Traccar', deviceId],
          ]
        : [
            ['POST URL', `${base}/gps/devices/${deviceId}/points`],
            ['Header', `x-device-token: ${token}`],
            ['Body', '{ "points": [{ "ts", "lat", "lng", "speed", "heading", "accuracy" }] }'],
          ];
  return (
    <div className="flex flex-col gap-3">
      <p className="border-l-[3px] border-marigold bg-marigold-tint px-3 py-2 text-[14px]">
        Copy these settings now. The token is shown only once; if it is lost, retire this tracker and register it again.
      </p>
      <dl className="flex flex-col gap-3">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="text-[13px] text-muted">{k}</dt>
            <dd className="flex items-start gap-2">
              <code className="block flex-1 break-all rounded border border-rule bg-paper px-2 py-1.5 text-[13px]">{v}</code>
              <Button variant="ghost" className="h-8 px-2 text-[13px]" onClick={() => navigator.clipboard?.writeText(v)}>
                Copy
              </Button>
            </dd>
          </div>
        ))}
      </dl>
      {protocol === 'TRACCAR_FORWARD' ? (
        <p className="text-[14px] text-muted">
          Traccar receives the tracker's own protocol and forwards each position here, so any of the trackers Traccar supports can be connected.
        </p>
      ) : null}
    </div>
  );
}

export function VehicleDevices({ vehicleId }: { vehicleId: string }) {
  const { can, me } = useSession();
  const devices = useQuery({ queryKey: ['devices', vehicleId], queryFn: () => api<{ items: Device[] }>(`/v1/vehicles/${vehicleId}/devices`) });
  const [registering, setRegistering] = useState(false);
  const retire = useSave<{ id: string }>('POST', (b) => `/v1/devices/${b.id}/retire`, [['devices', vehicleId]]);
  const operator = can('device:write') && !me.fleetOwnerId;
  const active = devices.data?.items.find((d) => d.status === 'ACTIVE');

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[20px] font-semibold">GPS tracker</h2>
        {operator && !active ? (
          <Button variant="secondary" onClick={() => setRegistering(true)}>
            Register tracker
          </Button>
        ) : null}
      </div>
      {devices.error ? <ErrorNote error={devices.error} /> : null}
      {!devices.data?.items.length ? (
        <Empty title="No tracker registered">
          Register the GPS device fitted to this truck to see it on the live map. You need the device's ID, usually its IMEI.
        </Empty>
      ) : (
        <Table head={['Device ID', 'Connection', 'Registered', 'Status', '']}>
          {devices.data.items.map((d) => (
            <tr key={d.id}>
              <Td className="tabular-nums">
                {d.deviceId}
                {d.label ? <span className="block text-[13px] text-muted">{d.label}</span> : null}
              </Td>
              <Td className="text-[14px]">{protocolLabel[d.protocol]}</Td>
              <Td>{formatDate(d.createdAt)}</Td>
              <Td>
                <Status value={d.status === 'ACTIVE' ? 'Active' : 'Retired'} tone={d.status === 'ACTIVE' ? 'done' : 'neutral'} />
              </Td>
              <Td className="text-right">
                {operator && d.status === 'ACTIVE' ? (
                  <Button
                    variant="ghost"
                    busy={retire.isPending}
                    onClick={() => {
                      if (confirm(`Retire tracker ${d.deviceId}? It will stop being accepted immediately.`)) retire.mutate({ id: d.id });
                    }}
                  >
                    Retire
                  </Button>
                ) : null}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      <ErrorNote error={retire.error} />
      {registering ? <RegisterDevice vehicleId={vehicleId} onClose={() => setRegistering(false)} /> : null}
    </section>
  );
}

function RegisterDevice({ vehicleId, onClose }: { vehicleId: string; onClose: () => void }) {
  const [deviceId, setDeviceId] = useState('');
  const [protocol, setProtocol] = useState<DeviceProtocol>('OSMAND_HTTP');
  const [label, setLabel] = useState('');
  const [result, setResult] = useState<{ token: string; device: Device } | null>(null);
  const save = useSave<object, { token: string; device: Device }>('POST', `/v1/vehicles/${vehicleId}/devices`, [['devices', vehicleId]], setResult);

  return (
    <Sheet
      open
      title={result ? 'Connect the tracker' : 'Register GPS tracker'}
      onClose={onClose}
      footer={
        result ? (
          <Button onClick={onClose}>I have copied the settings</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button busy={save.isPending} onClick={() => save.mutate({ deviceId, protocol, ...(label ? { label } : {}) })}>
              Register tracker
            </Button>
          </>
        )
      }
    >
      {result ? (
        <SetupInstructions protocol={result.device.protocol} deviceId={result.device.deviceId} token={result.token} />
      ) : (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ deviceId, protocol, ...(label ? { label } : {}) }); }}>
          <Field label="Device ID" hint="Usually the 15-digit IMEI on the tracker's label." error={save.errors['deviceId']}>
            {(id, d) => <Input id={id} aria-describedby={d} value={deviceId} onChange={(e) => setDeviceId(e.target.value.trim())} required />}
          </Field>
          <Field label="How it connects">
            {(id) => (
              <Select id={id} value={protocol} onChange={(e) => setProtocol(e.target.value as DeviceProtocol)}>
                {DEVICE_PROTOCOLS.map((p) => (
                  <option key={p} value={p}>
                    {protocolLabel[p]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Label" hint="Optional, for example: dashboard unit, fitted Jan 2027.">
            {(id, d) => <Input id={id} aria-describedby={d} value={label} onChange={(e) => setLabel(e.target.value)} />}
          </Field>
          <ErrorNote error={save.error} />
        </form>
      )}
    </Sheet>
  );
}
