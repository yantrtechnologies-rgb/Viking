// k6: 20 dashboard users. Each keeps the live map open (WebSocket) and browses every 10-20 s.
import http from 'k6/http';
import ws from 'k6/ws';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const API = __ENV.API;
const WS = __ENV.WS;
const TOKEN = __ENV.ID_TOKEN;
const devices = JSON.parse(open('./devices.json'));
const gpsToScreen = new Trend('gps_to_screen_ms', true);
const auth = { headers: { authorization: `Bearer ${TOKEN}` } };
const today = new Date().toISOString().slice(0, 10);

export const options = {
  scenarios: {
    map: { executor: 'constant-vus', vus: 20, duration: __ENV.DURATION || '30m', exec: 'liveMap' },
    browse: { executor: 'constant-vus', vus: 20, duration: __ENV.DURATION || '30m', exec: 'browse' },
  },
  thresholds: {
    'http_req_duration{kind:api}': ['p(95)<1000'],
    'http_req_duration{kind:trail}': ['p(95)<2000'],
    gps_to_screen_ms: ['p(95)<5000'],
    http_req_failed: ['rate<0.01'],
  },
};

export function liveMap() {
  ws.connect(`${WS}?token=${encodeURIComponent(TOKEN)}`, {}, (socket) => {
    socket.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type !== 'positions') return;
      for (const p of msg.items) gpsToScreen.add(Date.now() - Date.parse(p.deviceTs));
    });
    socket.setTimeout(() => socket.close(), 25 * 60 * 1000);
  });
}

export function browse() {
  const get = (path, kind = 'api') => http.get(`${API}${path}`, { ...auth, tags: { kind } });
  check(get('/v1/tracking/positions'), { positions: (r) => r.status === 200 });
  sleep(5 + Math.random() * 5);
  check(get('/v1/trips?status=IN_TRANSIT'), { trips: (r) => r.status === 200 });
  sleep(5 + Math.random() * 5);
  check(get(`/v1/reports/overview?from=${today.slice(0, 8)}01&to=${today}`), { overview: (r) => r.status === 200 });
  const v = devices[Math.floor(Math.random() * devices.length)].vehicleId;
  const from = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  check(get(`/v1/tracking/vehicles/${v}/trail?from=${encodeURIComponent(from)}&to=${encodeURIComponent(new Date().toISOString())}`, 'trail'), { trail: (r) => r.status === 200 });
  sleep(5 + Math.random() * 5);
}
