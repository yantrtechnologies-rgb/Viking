# Trackers: fitting guide and what has been proven

## How a tracker reaches Viking

Viking takes positions over HTTPS only (decided 27 December 2026: no gateway server is run).

| The tracker can... | Then it connects... |
|---|---|
| Send HTTPS itself (OsmAnd-style GET or POST, or JSON) | Directly: register it on the truck in Viking and enter the address and token in the tracker. |
| Only speak TCP or UDP (most Teltonika, Queclink, Concox and AIS-140 units) | Through its vendor's platform, which forwards to a Viking webhook or is read by Viking's fetcher. See `02-adapter-guide.md`. |
| Report to a Traccar server you already run | Through Traccar's position forwarding, to Viking's Traccar address. |
| Nothing: the truck has no tracker | The driver's phone, while the Viking Driver app is open on screen. |

## Registering a tracker that sends HTTPS itself

1. In Viking open the truck (Fleet → Trucks), and under GPS trackers click Register.
2. Enter the tracker's ID (usually the IMEI printed on it) and choose its protocol.
3. Viking shows the address and a token once. Enter them in the tracker's configuration tool.
4. Power the tracker, wait for a fix under open sky, and watch the truck appear on
   Tracking → Live fleet.

| Protocol | Address | Token goes in |
|---|---|---|
| OsmAnd | `https://api.viking.xolnet.in/gps/osmand?id=<tracker id>&lat=..&lon=..&timestamp=..` | `&token=<token>` |
| Traccar forwarding | `https://api.viking.xolnet.in/gps/traccar` | `?token=<token>` |
| Viking JSON | `https://api.viking.xolnet.in/gps/devices/<tracker id>/points` | header `x-device-token` |

Viking JSON takes up to 100 positions in one call, so a tracker that was out of coverage can
catch up: `{ "points": [{ "ts": "2026-12-27T10:00:00Z", "lat": 20.46, "lng": 85.88, "speed": 42 }] }`.

## Fitting checklist

- **Power:** wire to a permanent feed from the truck's battery through the fuse supplied, not
  to a switched accessory line, or the tracker dies with the key. Most trucks here are 24 V;
  check the tracker accepts it.
- **Ignition wire:** connect it. Without it Viking cannot tell idling from parked, and the
  idling alert and "standing with engine on" stay blank.
- **Antennas:** GPS antenna facing the sky with no metal above it; keep it away from the
  radio. A tracker under a steel dashboard gives rough fixes that Viking marks as rough.
- **SIM:** a data SIM with a plan that does not lapse; note the provider and SIM number on the
  tracker's record in Viking so a silent tracker can be chased.
- **Reporting interval:** 10 to 30 seconds while moving and 5 minutes while parked is a good
  balance. Faster costs more data and adds nothing to trips or alerts.
- **Fuel sensor (optional):** only a tracker with a calibrated fuel sensor gives tank level,
  fills and sudden drops. Enter the tank size on the truck so percentages become litres.
- **After fitting:** record the maker, model, firmware and fitting date on the tracker
  (Tracking → Trackers), and drive the truck round the block to see a clean line on the map.

## What Viking shows about a tracker's health

Tracking → Trackers lists every tracker with one of: reporting, quiet (no position for 15
minutes by default), offline (60 minutes), never reported, or retired. The two times can be
changed per company. A tracker that reports 5 volts or less from the truck's battery raises a
"tracker lost its power feed" alert.

## Compatibility: what has actually been proven

A model goes on this list only after a real unit has sent positions to the live system.
Nothing has been proven on a physical tracker yet.

| Source | State | Proven how |
|---|---|---|
| Viking Driver app (phone GPS) | Works | Used on a phone against the live site. |
| Viking JSON over HTTPS | Works at the protocol level | 500 simulated trackers against the live site on 27 December 2026; no physical unit yet. |
| OsmAnd protocol | Built and tested in code | Not yet tried with a physical tracker or the OsmAnd app. |
| Traccar forwarding | Built and tested in code | Not yet tried against a real Traccar server. |
| Generic webhook and fetched API | Built and tested in code | Not yet connected to a real provider. |
| Tata Fleet Edge | Not built | Waiting for Tata's API documents, credentials and sandbox. |
| Ashok Leyland iAlert, BharatBenz, Eicher, Fleetx, WheelsEye | Not built | Each needs the provider to grant access. |
| Teltonika, Queclink, Concox, AIS-140 units (TCP or UDP) | Through the vendor's platform only | No model tried yet. |
| Simulated provider | Works | For demonstrations; clearly labelled, never real data. |

To add a model: fit one unit, register it, drive, and check on the live map that positions
arrive in order with sensible speed and heading, that ignition changes show, and that a period
without coverage is filled in afterwards. Then add a row here with the model, firmware and date.
