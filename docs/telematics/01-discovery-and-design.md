# Viking telematics: discovery, design and plan (Phase 1)

Prepared 27 December 2026 against the "Universal GPS & Telematics Integration" brief, from a
read of the code at commit `4f08a24`. Nothing in this document has been built yet.

## 1. Summary

Viking already has the foundation the brief asks for. Positions arrive from three sources
(trackers over HTTPS, tracker companies by webhook or scheduled fetch, and the driver's phone),
are stored per company, appear on a live map over a WebSocket, and feed alerts, geofences and
route checks. What is missing is mostly depth, not a rebuild:

- **Providers are a field-mapping form, not adapters.** There is no Tata Fleet Edge client, no
  token refresh, no live connection test, no retry or rate-limit handling.
- **Only position is stored.** Odometer, fuel level, engine data and fault codes are dropped.
- **Trackers must speak HTTPS.** Teltonika, Queclink, Concox and most AIS-140 units speak TCP or
  UDP, which needs an always-on gateway server. Viking has none.
- **GPS does not yet inform trips, fuel or billing.** No distance travelled, no playback, no
  fuel-sensor analysis.
- **Plans only limit truck count.** There are no per-feature entitlements.
- **Operations are thin.** No alarms, no health history, no platform health page.

Three things need your decision before parts of the work can start (section 7). The most
important: direct hardware needs one small always-on server, which breaks the "no EC2" rule
Viking was built under.

## 2. What exists today, against the brief

| Brief section | Today | Gap |
|---|---|---|
| 3. Providers | Four presets: Tata Fleet Edge (fetch), AIS-140 via gateway (push), vendor webhook, vendor API. Phone GPS. | Tata is a blank preset with no real client. No Ashok Leyland, BharatBenz, Eicher, Fleetx or WheelsEye adapters. |
| 4. Tata Fleet Edge | Preset name only. | Everything: needs Tata's API documents and credentials first. A simulated provider can stand in. |
| 4.2 Vehicle fields | Registration, type, make, model, capacity, tank, expected km/l, odometer. Engine and chassis numbers exist in the database. | Chassis and engine numbers are not on any screen. No year of manufacture, provider customer ID, fleet ID, external vehicle ID, authorisation or subscription status. |
| 5. Adapter framework | One generic mapping engine shared by all presets. | No adapter interface, no declared capabilities, no connection test, vehicle list, token refresh or disconnect. |
| 6. Direct hardware | HTTPS only: OsmAnd, Traccar forward, Viking JSON. Per-device token. | No TCP, UDP or MQTT. No gateway. Registration keeps only device ID, protocol and a label. |
| 7.1 Provider management | Add, pause, resume, paste-a-sample preview, last-run status. | No edit, delete, credential rotation, live test, sync log, API usage, connected-vehicle list. Lives under Tracking, not Settings. |
| 7.2 Device inventory | Devices are a section of each vehicle page. Statuses: active, retired. | No inventory page. A device cannot exist without a truck. No lifecycle statuses, thresholds, firmware, SIM or power details. |
| 8. Data model | Latitude, longitude, accuracy, speed, heading, altitude, battery %, ignition, source, device time, received time. Duplicates ignored; an older point never replaces a newer position. 90-day history. | Odometer, fuel, RPM, engine temperature, battery voltage, engine hours, fault codes and validity flag are not stored. Latest position omits ignition. |
| 9. Live dashboard | WebSocket live map, freshness states (live, delayed, last known), vehicle list, focus, geofence overlay. | No moving / parked / idling / offline states or count tiles, clustering, heading arrow, filters or playback. A trail API exists but no screen uses it. |
| 10. Trips | Stages are set by people; the phone's position is attached. Planned route line. Detention from stage times. Customer tracking link. | No GPS-assisted start or end, distance travelled, durations, ETA, planned-versus-actual, playback, or geofence-based loading and unloading detection. |
| 11. Fuel | Manual entries with six checks (duplicate bill, over tank, odometer backwards, low mileage, odd price, far from truck). Mileage from odometer readings. | No fuel-sensor data, refill or drain detection, per-trip or per-km consumption from GPS distance. |
| 12. Geofences and alerts | Circles, six purposes. Alerts: enter, exit, overspeed, long stop, no signal, route deviation, SOS, breakdown. Acknowledge, escalation, WhatsApp, deduplication. | No polygons, visit or dwell record, severity, per-truck thresholds, close state. Missing alert kinds: idling, unexpected movement, fuel drain, power cut, delayed delivery. No email or push. |
| 13. Billing and profit | Profitability, detention, invoices, Tally export. | None of it uses GPS distance or GPS waiting time. |
| 14. AWS | Serverless: Lambda, API Gateway, DynamoDB for positions, PostgreSQL for records, WebSocket. | No gateway server, no buffer queue, no retry or dead-letter path for ingest or the fetcher. |
| 15. Database | Integration, device, alert, geofence and alert-state tables; positions in DynamoDB. | No capability, sync-log, mapping, consent, fuel-telemetry, geofence-event or trip-event tables. |
| 16. Security | Company isolation in the database, sealed provider secrets, hashed tokens, TLS. | No webhook signatures, replay protection, consent record, or separate permission for location history. |
| 17. Roles | Company admin, manager, accountant, fleet owner, driver, helper. | See 16: drivers and helpers can read a truck's trail today. |
| 18. Entitlements | Plan = name, truck limit, price. Limit checked when a truck is added. | No feature switches, no per-truck billing, no retention by plan. Reactivating a truck skips the limit. |
| 19. Monitoring | Last-run status per connection; three dead-letter queues. | No alarms, dashboards, cost alarm, sync history, or platform health page. |
| 20. Testing | Tests for tracking, connections, alerts, routes, phone GPS. A 100-truck load script that has never been run. | No tests on the fetcher, the writer or the WebSocket; no 500 or 1,000-truck run. |
| 23. Documents | README section and the in-app Help guide. | No hardware guide, adapter documentation, runbook or compatibility matrix. |

## 3. Proposed design

### 3.1 Shape

```mermaid
flowchart LR
  subgraph Sources
    OEM[OEM and vendor APIs<br/>Tata Fleet Edge, Fleetx, ...]
    HOOK[Vendor webhooks]
    HW[Trackers on TCP/UDP<br/>Teltonika, Queclink, Concox, AIS-140]
    HTTP[Trackers on HTTPS]
    PHONE[Driver app]
  end
  subgraph Viking
    FETCH[Fetcher<br/>per-provider adapter]
    GW[Gateway server<br/>Traccar]
    INGEST[Ingest]
    NORM[Normaliser<br/>one telemetry format]
    LATEST[(Latest position<br/>DynamoDB)]
    HIST[(History<br/>DynamoDB, 90 days)]
    PG[(PostgreSQL<br/>registry, consents, events)]
    RULES[Rules<br/>alerts, geofences, trips, fuel]
    WS[WebSocket]
  end
  OEM --> FETCH --> NORM
  HOOK --> INGEST
  HTTP --> INGEST
  PHONE --> INGEST
  HW --> GW -->|HTTPS| INGEST
  INGEST --> NORM
  NORM --> LATEST --> WS --> MAP[Live map]
  NORM --> HIST
  LATEST --> RULES --> PG
```

### 3.2 Adapter framework

One interface, one file per provider, in `apps/api/src/telematics/adapters/`. The existing
mapping engine becomes two adapters (generic API and generic webhook), so current connections
keep working unchanged.

| Operation | Purpose |
|---|---|
| `capabilities` | What the provider can supply: position, ignition, odometer, fuel level, engine data, fault codes, history, webhooks, vehicle list. Screens show "Not available from this provider" for the rest. |
| `authenticate`, `refreshCredentials` | Obtain and renew access; mark the connection "Authentication failed" when it cannot. |
| `testConnection` | A real call, made from the Add connection screen. |
| `listVehicles`, `validateVehicle` | Which trucks this customer may see; refuse a truck the provider does not list for them. |
| `fetchLatest`, `fetchHistory` | Positions and telemetry, in Viking's one format. |
| `handleWebhook` | Verify the sender, then parse. |
| `health`, `disconnect` | Status for the health page; stop collecting. |

Adapters planned: `GenericApi`, `GenericWebhook`, `Traccar`, `MobileGps`, `Mock`, then
`TataFleetEdge` once Tata's documents arrive. Others (Ashok Leyland, BharatBenz, Eicher, Fleetx,
WheelsEye) are added one at a time as a customer needs them and the vendor grants access.

The fetcher gains what it lacks: exponential backoff, respect for the provider's rate limit,
a dead-letter queue, and a row per run in a sync log.

### 3.3 Direct hardware

Trackers that speak TCP or UDP need a server that is always listening; Lambda cannot do it.
The proposal is one small server running **Traccar** (open source, Apache 2.0 licence, decoders
for Teltonika, Queclink, Concox and AIS-140 units), which forwards every position to Viking's
existing HTTPS ingest. Viking stays the system of record: devices are registered in Viking and
pushed to Traccar, never the other way.

- One `t4g.small` server with a fixed public address, only the needed device ports open.
- No customer data kept on it beyond a short buffer.
- At 1,000+ trucks: two servers behind a network load balancer.

Writing protocol decoders ourselves is not proposed.

### 3.4 Data model

History stays in DynamoDB (it is already partitioned per truck per day and deletes itself after
90 days). PostGIS is not justified: geofence and route checks already run on the latest point in
memory. PostgreSQL holds the registry and the events people act on.

New or extended, following the existing naming and row-level isolation:

| Table | Holds |
|---|---|
| `gps_provider`, `provider_capability` | The catalogue of supported providers and what each can supply (platform-managed). |
| `gps_integration` (extended) | Status, last success, failure count, sync interval, entitlement link. |
| `gps_sync_log` | One row per fetch or webhook batch: received, stored, rejected, duration, error. |
| `gps_device` (extended) | Manufacturer, model, serial, IMEI, firmware, SIM, install date, lifecycle status; a device may exist unassigned. |
| `vehicle_gps_mapping` | Which device or provider vehicle feeds which truck, with dates. |
| `vehicle_data_consent` | Who authorised sharing for which truck and provider, when, and when it was withdrawn. |
| `geofence_event` | Each entry and exit with dwell time, whether or not it raised an alert. |
| `vehicle_trip_event` | GPS-derived trip facts: departures, arrivals, stops, distance. |
| `fuel_telemetry_event` | Detected refills and suspected drains, each awaiting validation. |
| `vehicle` (extended) | Year of manufacture; chassis and engine numbers on the screens. |
| `plan` (extended) | Feature switches and limits. |

Telemetry gains optional fields: odometer, fuel level (percent and litres kept separately),
RPM, engine temperature, battery voltage, engine hours, fault codes, validity. A missing value
stays missing; it is never stored as zero.

### 3.5 Entitlements

Each plan carries a list of features and limits (live tracking, history days, advanced
telemetry, fuel analytics, geofence count, notification channels, profitability, reports,
advanced integrations). The server checks the entitlement on every relevant request; the screens
only hide what the server would refuse anyway. Starter, Professional and Expert are then three
rows of settings you can change without a release.

## 4. Plan

Phases follow the brief. Each ends in something deployable; nothing existing is removed.

| Phase | Work | Depends on |
|---|---|---|
| **2a. Framework** | Adapter interface, capability catalogue, existing presets moved onto it, simulated provider (clearly labelled on screen), sync log, backoff and rate limits, live connection test, edit / delete / rotate credentials. | Nothing |
| **2b. Registration** | Vehicle fields (chassis, engine, year, provider IDs), consent record, device inventory page with lifecycle statuses and configurable stale and offline thresholds. | Nothing |
| **2c. Telemetry** | Extended data format end to end; latest position carries ignition; moving / idling / parked / offline status. | 2a |
| **2d. Tata Fleet Edge** | The real adapter and onboarding flow. | Tata's API documents, credentials and sandbox |
| **3. Hardware** | Gateway server, device sync to it, one tracker model proven end to end, hardware guide. | Your approval of the server; a physical tracker and SIM |
| **4a. Live dashboard** | Count tiles, status colours, heading, clustering, filters, playback. | 2c |
| **4b. Trips** | Distance travelled, durations, ETA, planned versus actual, playback, geofence-assisted arrival and departure offered for a person to confirm. | 2c |
| **4c. Geofences and alerts** | Polygons, visit record, severity, per-truck thresholds, new alert kinds, email alerts. | 2c |
| **4d. Fuel** | Sensor level, refill and suspected-drain detection as items to validate, per-trip and per-km consumption. | 2c and a provider that supplies fuel data |
| **4e. Billing and profit** | GPS distance and waiting time shown for review on trips, profitability and detention. Nothing is invoiced automatically. | 4b |
| **4f. Entitlements** | Feature switches on plans, enforced on the server; per-truck usage for billing. | Your package definitions |
| **5. Production readiness** | Alarms, platform health page, cost alarm, load runs at 50 / 500 / 1,000+, security pass, runbook and documents. | Your go-ahead for load tests |

Recommended order: 2a, 2b, 2c, 4a, 4b, 4c, 4f, 5, with 2d, 3 and 4d slotted in as soon as their
outside dependencies arrive.

Push notifications are left until the store apps are published; email alerts can come sooner
because Viking's email sender is already approved.

## 5. Cost estimate

Mumbai prices read from AWS on 27 December 2026; rupees at ₹85 to the dollar. These are the
**extra** monthly costs of telematics, on top of what Viking costs today. They assume a truck
moves 10 hours a day and reports every 5 minutes while parked.

Cost per million positions is about $3.5: two DynamoDB writes ($1.42), the HTTPS request
($1.05), and the Lambda, stream and WebSocket work around it.

**Per truck, per month**

| Reporting interval | Positions a month | Cost |
|---|---|---|
| 60 seconds | about 23,000 | $0.08 (₹7) |
| 30 seconds | about 41,000 | $0.14 (₹12) |
| 10 seconds | about 113,000 | $0.40 (₹34) |

**Per fleet, per month, including the gateway and history storage**

| Fleet | 60 s | 30 s | 10 s |
|---|---|---|---|
| 50 trucks | $18 (₹1,500) | $21 (₹1,800) | $34 (₹2,900) |
| 500 trucks | $56 (₹4,800) | $90 (₹7,700) | $220 (₹18,700) |
| 1,000 trucks | $105 (₹8,900) | $175 (₹14,900) | $440 (₹37,400) |
| 5,000 trucks | $520 (₹44,200) | $860 (₹73,100) | $2,200 (₹187,000) |

What is in those figures:

- **Gateway server:** about $14 a month for one `t4g.small` with disk and a public address;
  about $65 at 5,000 trucks for two larger servers and a load balancer. Not needed at all if
  every truck uses an OEM or vendor connection.
- **History storage:** about $0.01 per truck per month for 90 days.
- **Alert checking:** grows with fleet size; about $30 a month at 5,000 trucks.

Not included: any fee Tata or another provider charges for API access, SIM cards and data, and
WhatsApp message fees.

At 500 trucks and above, history can be written in chunks instead of one row per position,
which cuts the largest line by roughly 40%. It is not worth the complexity at 50 trucks.

## 6. Problems found in the existing code

Worth fixing during Phase 2 whatever else is decided:

1. **Drivers and helpers can read any truck's 24-hour trail** in their company. History should
   need its own permission and leave an audit entry.
2. **The truck limit can be bypassed** by reactivating an inactive truck.
3. **A retired tracker can still be accepted for up to a minute**, because the registry is cached.
4. **Chassis number matching is offered on connections, but no screen can enter a chassis number.**
5. **No alarms exist.** A provider outage or a stuck fetcher would go unnoticed.
6. **Rejected webhook calls are not recorded**, so a wrong token looks like silence.
7. **Back-filled positions raise no alerts.** This is deliberate, but should be stated in Help.
8. **The load test has never been run.**

## 7. Decisions

**Decided on 27 December 2026: Viking stays HTTPS-only.** No gateway server will be run. Section
3.3 and Phase 3 are therefore not built. Trackers that speak only TCP or UDP (most Teltonika,
Queclink, Concox and AIS-140 units) reach Viking through their vendor's platform, by webhook or
API. The gateway line drops out of the cost tables in section 5: about $14 a month less up to
1,000 trucks, about $65 less at 5,000.

Still open:

1. **Tata Fleet Edge access.** The real integration cannot start without Tata's API documents,
   credentials, sandbox and commercial terms. Until then a simulated provider stands in, labelled
   as simulated on every screen.
2. **Package contents.** Which features and limits belong in Starter, Professional and Expert,
   and the per-truck price for each.

## 8. What cannot be promised

- **OEM and vendor APIs.** Ashok Leyland, BharatBenz, Eicher, Fleetx and WheelsEye each decide
  whether to grant access and on what terms. Viking will not scrape their websites or use
  undocumented endpoints.
- **Data a provider does not supply.** Fuel level, engine data and fault codes appear only where
  the truck's equipment and the provider's API offer them.
- **Tracking with the driver app closed.** The phone app reports only while open on screen.
- **GPS as proof.** A position never proves loading or delivery by itself; it supports the
  photos and confirmations Viking already records.
- **Hardware compatibility** is confirmed model by model, on a real device, before it goes in
  the compatibility list.

## 9. Progress

| Phase | State |
|---|---|
| 2a. Framework | Built and live (27 December 2026): adapters, provider catalogue with capabilities, simulated provider, retry and backoff, rate limits, fetch interval, Test now, 14-day sync log, edit, key replacement, disconnect. |
| 2b. Registration | Built and live (27 December 2026): chassis number, engine number and year of manufacture on the truck forms; Edit details; tracker inventory with lifecycle statuses and configurable quiet and offline times; tracker details (maker, model, SIM, firmware, fitting date); consent record for fleet owners' trucks, enforced at ingest. |
| 2c. Telemetry | Built and live (27 December 2026): odometer, fuel level (percent and litres kept apart), engine speed, temperature and hours, battery voltage, fault codes and a validity flag carried from trackers and provider mappings through to the latest position; moving, idling, parked and offline status. |
| 4a. Live dashboard | Complete and live (27 December 2026): count tiles, status filter and colours, heading arrow, vehicle-data panel, filters by branch and source, grouping of close trucks, and 24-hour playback. |
| 4b. Trips | Complete and live (27 December 2026): distance, driving, standing and idle time, speed, stops, planned versus actual distance, the road taken beside the planned route, playback, a rough arrival time, and the next stage offered from a marked place for a person to confirm. |
| 4c. Geofences and alerts | Complete and live (27 December 2026): visits to marked places, the engine-idling, late-delivery and driven-without-a-trip alerts, alert urgency, a truck's own speed limit, a closed state for alerts with an outcome, alerts by email, and places drawn as a boundary. |
| 4d. Fuel | Live (27 December 2026): tank level over time, fills, sudden drops while standing, fuel used, mileage, fills compared with recorded fuel entries, and fuel figures on a trip's journey. The simulated provider now reports a made-up tank level. No real source has sent fuel readings yet. |
| 4e. Billing review | Complete and live (27 December 2026): GPS time at marked places beside the waiting time detention is charged on, GPS distance beside the priced or planned distance, and GPS distance kept on each trip and shown by trip in the profitability report. Nothing is charged or changed automatically. |
| 4f. Entitlements | Live (27 December 2026): five extras (location history, GPS connections, alert messages, fuel from the tracker, GPS check before billing) that a plan includes or leaves out, enforced on the server and hidden in the app. Which extras go in Starter, Professional and Expert, and their prices, are still Xolnet's to decide; until then every plan includes everything. Per-truck usage for billing is the existing Plans and usage page. |
| 5. Production readiness | Live (27 December 2026): eleven alarms that email viking@xolnet.in (app errors, the minute checker, tracker and provider reading, message sending, three parked-event queues, database power and space), a Platform health page for Xolnet, an operations runbook, and database changes now run before new code is switched in. Load runs on the live site (27 December 2026): 50 trucks clean; 200 trucks reached the account's limit of 10 Lambda functions at once, so 500 and 1,000 wait for AWS to raise that limit. Results are in docs/runbooks/operations.md. |
| Later additions (27 December 2026) | Built, not yet deployed: alerts for a sudden fuel drop and for a tracker losing its power feed; signed provider webhooks with replay protection and a signed-only switch; plan limits on days of location history and number of marked places; the adapter guide (`02-adapter-guide.md`) and the hardware guide with the compatibility list (`03-hardware-and-compatibility.md`). |
| Still not built | Trackers kept in stock without a truck; the list of trucks each connection feeds and its API usage; a buffer queue in front of the tracker receiver; automated tests of the fetcher and the live-map socket against AWS; push notifications (waiting for the store apps); the real Tata adapter (waiting for Tata); load runs at 500 and 1,000 trucks (waiting for AWS to raise the Lambda limit, case 179837454600138). |

Differences from the design above, decided while building:

- **The sync log is kept in DynamoDB, not PostgreSQL.** The fetcher runs outside the private network and cannot reach the database; the log deletes itself after 14 days.
- **A tracker still cannot exist without a truck.** Unassigned stock is not tracked; a tracker is registered on a truck and retired from it.
- **Provider IDs per truck (customer ID, fleet ID, external vehicle ID) are not stored yet.** They belong with the real Tata adapter, whose documents will say which are needed.
- **Consent applies from now on.** Trucks indexed before this change keep being fed until their record is next saved.

Existing faults found and fixed along the way:

- Any change to a truck reset its odometer to 0 and tried to mark it company-owned, so changing a leased truck failed. The same fault reset a fleet owner's type to "individual" and a customer's payment terms to 30 days on any edit.
- Location history was readable by drivers and helpers.
- The truck limit could be bypassed by reactivating an inactive truck.
