// After a run: every point the API accepted must be in the 24 h trail of its truck.
import { readFileSync } from 'node:fs';

const API = process.env.API ?? 'https://api.viking.xolnet.in';
const TOKEN = process.env.ID_TOKEN;
const SINCE = process.env.SINCE ?? new Date(Date.now() - 2 * 3600 * 1000).toISOString();
const ACCEPTED = Number(process.env.ACCEPTED); // gps_points_accepted from the k6 summary
if (!TOKEN || !ACCEPTED) throw new Error('Set ID_TOKEN, and ACCEPTED to the k6 gps_points_accepted count');
const devices = JSON.parse(readFileSync(new URL('./devices.json', import.meta.url), 'utf8'));
let stored = 0;
for (const d of devices) {
  const res = await fetch(`${API}/v1/tracking/vehicles/${d.vehicleId}/trail?from=${encodeURIComponent(SINCE)}&to=${encodeURIComponent(new Date().toISOString())}`, { headers: { authorization: `Bearer ${TOKEN}` } });
  const body = await res.json();
  stored += (body.points ?? body.items ?? []).length;
}
console.log(`Accepted ${ACCEPTED}, stored ${stored}: ${stored >= ACCEPTED ? 'no points lost' : `${ACCEPTED - stored} LOST`}`);
process.exit(stored >= ACCEPTED ? 0 : 1);
