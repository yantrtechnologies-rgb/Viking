// Seeds the Load Test company with 100 trucks, each with a tracker. Writes devices.json.
import { writeFileSync } from 'node:fs';

const API = process.env.API ?? 'https://api.viking.xolnet.in';
const TOKEN = process.env.ID_TOKEN;
const COUNT = Number(process.env.TRUCKS ?? 100);
if (!TOKEN) throw new Error('Set ID_TOKEN to the Load Test admin ID token');

async function call(method, path, body) {
  const res = await fetch(API + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${data.message ?? ''}`);
  return data;
}

const me = await call('GET', '/v1/me');
if (!/load test/i.test(me.tenantName ?? '')) throw new Error(`Refusing to seed "${me.tenantName}": use the Load Test company only`);
const branch = (await call('GET', '/v1/branches')).items[0];
const existing = new Map((await call('GET', '/v1/vehicles')).items.map((v) => [v.registrationNo, v]));
const devices = [];
for (let i = 1; i <= COUNT; i++) {
  const reg = `LT01AA${String(i).padStart(4, '0')}`;
  const v = existing.get(reg) ?? (await call('POST', '/v1/vehicles', { branchId: branch.id, registrationNo: reg, vehicleType: 'Truck' }));
  const deviceId = `LT${String(i).padStart(13, '0')}`;
  const d = await call('POST', `/v1/vehicles/${v.id}/devices`, { deviceId, protocol: 'VIKING_JSON', label: 'Load test' });
  devices.push({ vehicleId: v.id, deviceId, token: d.token });
  if (i % 10 === 0) console.log(`${i} trucks ready`);
}
writeFileSync(new URL('./devices.json', import.meta.url), JSON.stringify(devices, null, 1));
console.log(`Wrote ${devices.length} devices to tests/load/devices.json`);
