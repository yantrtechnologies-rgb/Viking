# Connecting a GPS provider to Viking

For whoever sets up a connection, and for a provider's engineer who has to send or serve the
data. Viking takes positions over HTTPS only. A tracker that speaks only TCP or UDP reaches
Viking through its vendor's platform, by one of the two ways below.

## Two ways in

| Way | Who starts each exchange | Use it when |
|---|---|---|
| **Webhook** | The provider calls Viking each time a truck reports. | The provider can forward positions to an address. Fastest and cheapest. |
| **Fetched API** | Viking calls the provider on a timer (every 60 seconds to 1 hour). | The provider only offers an API to read from. |

Both are set up in Viking under **Tracking → GPS connections**. Adding, changing and testing a
connection needs the "GPS connections" extra on the company's plan.

## What Viking needs in each position

Required: which truck, latitude, longitude and the time the position was taken.

Optional, kept when sent: speed, heading, ignition, odometer, fuel level (percent of tank),
fuel in litres, engine speed, engine temperature, battery voltage, engine hours.

Viking does not need a fixed layout. When the connection is made, someone says where each value
sits in the provider's JSON using dot paths (`data.positions`, `gps.lat`, `vehicle.regNo`), and
checks it by pasting one real sample. Nothing in the sample is stored.

**Which truck:** by registration number (spaces and dashes are ignored), by the tracker's ID
as registered in Viking, or by chassis number.

**Time:** ISO 8601 text, or seconds or milliseconds since 1970. A position with no readable
time, more than five minutes in the future, or more than seven days old is refused. So is a
position at latitude 0, longitude 0, which is what a tracker sends when it has no fix.

**Units:** speed in km/h, metres a second or knots; odometer in kilometres or metres. Say which in the
connection.

## Webhook

Viking gives the connection an address and a token, shown once:

```
POST https://api.viking.xolnet.in/gps/hooks/<connection id>?token=<token>
Content-Type: application/json
```

The token may go in a header instead: `x-viking-token: <token>`.

The body is the provider's own JSON: one position, or a list (say where the list is with the
"items" path). Viking answers `200` with how many positions were stored, were duplicates, could
not be matched to a truck, or were invalid. `401` means a wrong address or token; `409` means
the connection is paused in Viking.

### Signing calls (recommended where the provider can)

A signed call proves the sender knows the token without sending it, and cannot be captured and
sent again later.

```
x-viking-timestamp: <seconds since 1970, now>
x-viking-signature: <hex HMAC-SHA256 of "<timestamp>.<body exactly as sent>">
```

The signing key is the **SHA-256 of the token, written as 64 lowercase hex characters**. Viking
stores only that hash, never the token itself.

```js
const crypto = require('crypto');
const key = crypto.createHash('sha256').update(token).digest('hex');
const timestamp = Math.floor(Date.now() / 1000).toString();
const signature = crypto.createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex');
```

A call whose time is more than five minutes from Viking's clock is refused. Tick **Accept
signed calls only** on the connection once signing works; unsigned calls are then refused even
with the right token.

## Fetched API

Viking needs the address, the method (GET or POST), the name of the header that carries the key
(for example `Authorization` with the prefix `Bearer`, or `x-api-key` with no prefix), the key
itself, and for POST an optional body. The key is encrypted with a key only the fetcher can
use; it is never shown again and never logged.

- **How often:** every 60 seconds at the fastest. Set it no faster than the provider allows.
- **When the provider fails:** Viking waits longer after each failure (up to an hour) and tries
  again by itself. A refused key (401 or 403) pauses the connection until the key is replaced.
  A "too many requests" answer is obeyed, including its Retry-After time.
- **Test now** on the connection runs one fetch straight away and shows what came back.
- **History** shows each run for 14 days: how many positions arrived, were stored, were
  duplicates, or named a truck Viking does not know.

## Rules that apply to every connection

- A truck that belongs to a fleet owner is fed only if the owner has agreed to share its
  position, unless the connection is the owner's own.
- A position older than one already stored for the truck is kept in the trail but never
  replaces the latest position.
- The same position sent twice is stored once.
- Positions are kept for 90 days.
- The simulated provider is for demonstrations. It is labelled as simulated everywhere, and it
  steps aside for 30 minutes whenever a real source reports for the truck.

## Named providers

Tata Fleet Edge, Ashok Leyland iAlert, BharatBenz, Eicher, Fleetx and WheelsEye appear in the
list as "needs provider access". Each connects by one of the two ways above once the provider
grants API access and supplies its documents. Viking does not read their websites or use
endpoints they have not documented. See `03-hardware-and-compatibility.md` for what has
actually been proven.
