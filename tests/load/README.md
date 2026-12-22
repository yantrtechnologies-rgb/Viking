# Load tests (spec §10 performance criteria)

Agreed workload: 100 trucks reporting every 30 s, 20 dashboard users, against a separate
**Load Test** company so no real company's data is touched. Tools: [k6](https://k6.io) and Node.

| Script | What it checks | Target |
|---|---|---|
| `gps.js` | 100 devices posting a fix every 30 s for 30 min; every accepted point must be stored | 0 acknowledged points lost, ingest P95 ≤ 1 s |
| `dashboard.js` | 20 users on the live map (WebSocket), trips, overview and 24 h trail | API P95 ≤ 1 s, GPS → screen P95 ≤ 5 s, 24 h trail ≤ 2 s |
| `verify.mjs` | Counts the points stored per device after the run against what `gps.js` was told was accepted | Equal |

## Run

1. Platform admin creates the company **Load Test** (slug `loadtest`) and its admin signs in once.
2. As that admin, seed 100 trucks with trackers. `ID_TOKEN` is the admin's ID token (browser dev tools,
   or `fetchAuthSession()` in the console). It writes `devices.json` here (git-ignored: it holds device tokens).

   ```
   ID_TOKEN=... node tests/load/seed.mjs
   ```
3. Run both at once (two terminals), for 30 minutes:

   ```
   k6 run -e API=https://api.viking.xolnet.in tests/load/gps.js
   k6 run -e API=https://api.viking.xolnet.in -e WS=<wsUrl from https://viking.xolnet.in/config.json> -e ID_TOKEN=... tests/load/dashboard.js
   ```
4. `ID_TOKEN=... ACCEPTED=<gps_points_accepted from the k6 summary> node tests/load/verify.mjs` compares stored points with accepted points.
5. Record results in `docs/security/phase6-security-review.md` (performance table), then suspend the
   Load Test company from the platform screen.

Cost of one 30-minute run: about 360,000 GPS writes and a few thousand API calls, well under ₹100.
