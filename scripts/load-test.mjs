#!/usr/bin/env node
/**
 * Load test for tracker positions: pretends to be N trackers, each sending one position every
 * few seconds, and reports how the service answered.
 *
 *   node scripts/load-test.mjs --base https://api.example --devices devices.json --trucks 500 --seconds 180 --every 10
 *
 * `devices.json` is the answer of the load-test setup function: { devices: [{ deviceId, token }] }.
 * The trackers belong to a throwaway company made for the test.
 *
 * It stops by itself if the service is clearly in trouble (more than --max-error-pct of
 * requests failing over 30 seconds, default 5), so a test never keeps pushing a struggling system.
 * Run it only against a system you are allowed to load.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const base = arg('base');
const file = arg('devices');
const trucks = Number(arg('trucks', '50'));
const seconds = Number(arg('seconds', '180'));
const every = Number(arg('every', '10'));
const maxErrorPct = Number(arg('max-error-pct', '5'));
const out = arg('out');
if (!base || !file) {
  console.error('Usage: node scripts/load-test.mjs --base <api url> --devices <file> [--trucks 50] [--seconds 180] [--every 10] [--out result.json]');
  process.exit(2);
}
const all = JSON.parse(readFileSync(file, 'utf8')).devices;
if (!Array.isArray(all) || all.length < trucks) {
  console.error(`The devices file has ${all?.length ?? 0} trackers; ${trucks} are needed.`);
  process.exit(2);
}
const devices = all.slice(0, trucks);

// Each truck drives round a small circle near Angul, so positions change and look like driving.
const position = (i, t) => {
  const a = (t / 240_000 + i / devices.length) * 2 * Math.PI;
  return { ts: new Date(t).toISOString(), lat: 20.84 + 0.2 * Math.sin(a) + (i % 50) * 0.002, lng: 85.1 + 0.2 * Math.cos(a) + Math.floor(i / 50) * 0.002, speed: 40 + (i % 20), accuracy: 8, heading: Math.round(((a * 180) / Math.PI + 90) % 360), ignition: true };
};

const latencies = [];
const statuses = new Map();
let sent = 0;
let failed = 0;
let recentSent = 0;
let recentFailed = 0;
let aborted = null;
const started = Date.now();
const endAt = started + seconds * 1000;

async function send(i) {
  const d = devices[i];
  const t0 = performance.now();
  let status = 0;
  try {
    const res = await fetch(`${base}/gps/devices/${d.deviceId}/points`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-token': d.token },
      body: JSON.stringify({ points: [position(i, Date.now())] }),
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
    await res.arrayBuffer();
  } catch {
    status = 0; // no answer: timed out or the connection failed
  }
  latencies.push(performance.now() - t0);
  statuses.set(status, (statuses.get(status) ?? 0) + 1);
  sent++;
  recentSent++;
  if (status !== 200) {
    failed++;
    recentFailed++;
  }
}

// Trackers are spread evenly over the interval, as real ones are.
const timers = devices.map((_, i) => {
  const loop = async () => {
    while (Date.now() < endAt && !aborted) {
      const next = Date.now() + every * 1000;
      await send(i);
      await new Promise((r) => setTimeout(r, Math.max(0, next - Date.now())));
    }
  };
  return new Promise((r) => setTimeout(r, ((i / devices.length) * every * 1000) | 0)).then(loop);
});

const watch = setInterval(() => {
  const pct = recentSent ? (recentFailed / recentSent) * 100 : 0;
  console.log(`${Math.round((Date.now() - started) / 1000)} s: ${sent} sent, ${failed} failed, last 30 s ${pct.toFixed(1)}% failing`);
  if (recentSent >= 20 && pct > maxErrorPct) aborted = `Stopped early: ${pct.toFixed(1)}% of requests failed in the last 30 seconds.`;
  recentSent = 0;
  recentFailed = 0;
}, 30_000);

await Promise.all(timers);
clearInterval(watch);

latencies.sort((a, b) => a - b);
const pick = (q) => (latencies.length ? Math.round(latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))]) : null);
const took = (Date.now() - started) / 1000;
const result = {
  base,
  trucks,
  everySeconds: every,
  ranSeconds: Math.round(took),
  requests: sent,
  requestsPerSecond: Math.round((sent / took) * 10) / 10,
  failed,
  failedPct: sent ? Math.round((failed / sent) * 1000) / 10 : 0,
  statuses: Object.fromEntries([...statuses].sort((a, b) => a[0] - b[0])),
  latencyMs: { median: pick(0.5), p95: pick(0.95), p99: pick(0.99), slowest: latencies.length ? Math.round(latencies.at(-1)) : null },
  stoppedEarly: aborted,
  startedAt: new Date(started).toISOString(),
};
console.log(JSON.stringify(result, null, 2));
if (out) writeFileSync(out, JSON.stringify(result, null, 2));
process.exit(aborted ? 1 : 0);
