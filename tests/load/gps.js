// k6: 100 trucks, one fix every 30 s each, for DURATION (default 30m).
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const API = __ENV.API;
const devices = JSON.parse(open('./devices.json'));
const accepted = new Counter('gps_points_accepted');
const refused = new Counter('gps_points_refused');

export const options = {
  scenarios: {
    trucks: { executor: 'constant-arrival-rate', rate: devices.length, timeUnit: '30s', duration: __ENV.DURATION || '30m', preAllocatedVUs: 50, maxVUs: 200 },
  },
  thresholds: {
    http_req_failed: ['rate<0.001'],
    'http_req_duration{kind:ingest}': ['p(95)<1000'],
    gps_points_refused: ['count==0'],
  },
};

let n = 0;
export default function () {
  // Round-robin so each device reports once per 30 s.
  const d = devices[(__VU * 7919 + n++) % devices.length];
  const t = Date.now();
  const angle = (t / 600000) % (2 * Math.PI);
  const res = http.post(
    `${API}/gps/devices/${d.deviceId}/points`,
    JSON.stringify({ points: [{ ts: t, lat: 20.3 + 0.05 * Math.sin(angle), lng: 85.8 + 0.05 * Math.cos(angle), speed: 42, accuracy: 8, ignition: true }] }),
    { headers: { 'content-type': 'application/json', 'x-device-token': d.token }, tags: { kind: 'ingest' } },
  );
  const ok = check(res, { 'accepted': (r) => r.status === 200 || r.status === 202 });
  if (ok) accepted.add(Number(res.json('stored') ?? 0) + Number(res.json('duplicates') ?? 0));
  else refused.add(1);
}
