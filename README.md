# Viking — Transportation ERP and Fleet Management SaaS

Multi-tenant platform for transport companies, hosted on AWS (account **Viking-Prod
`147053416259`**, region **ap-south-1 Mumbai**), served at **https://viking.xolnet.in** and
**https://api.viking.xolnet.in**. Design and decisions: [docs/00-pre-development-package.md](docs/00-pre-development-package.md).

## Tenancy model ("SaaS within SaaS")

| Level | Who | Sees |
|---|---|---|
| Platform | Xolnet super admins (Cognito group `platform-admin`) | Onboards and suspends companies |
| Company (tenant) | Transport company staff: admin, manager, accountant, driver, helper | Only their company's data (PostgreSQL row-level security on `app.tenant_id`) |
| Fleet owner (vendor) | People or firms who hand trucks to the company, which leases and operates them | Only their own record and trucks (restrictive row-level security on `app.fleet_owner_id`), never the company's customers, users or audit trail |

## Repository

```
packages/domain   permissions, default roles, validation (GSTIN, PAN, registration numbers)
packages/db       SQL migrations (schema + row-level security), Drizzle schema, audit hash chain
apps/api          Hono API + AWS Lambda handlers (api, migrate, migrate orchestrator, identity worker, outbox sweeper)
infra             AWS CDK: one stack, VikingPlatform (ap-south-1); it creates the CloudFront certificate and WAF in us-east-1 through the ACM/WAF APIs
```

## Local development

Requires Node.js 22 or later. No database or Docker needed: tests run a real PostgreSQL engine in-process (PGlite) as the restricted application role.

```powershell
npm install
npm test             # API + tenant isolation + vendor confinement + RBAC + audit tests
npm run typecheck
npm run synth        # build CloudFormation templates and Lambda bundles (no AWS access needed)
```

### Try the whole app on your computer, with demo data

```powershell
npm run local -w @viking/api        # API on port 8787, in-memory database, demo company loaded
npm run dev:local -w @viking/web    # web app on http://localhost:5173
```

This loads a demo transport company, Mahanadi Roadlines (Demo): seven trucks (two leased from a fleet owner), drivers, customers, rate cards with detention, eleven trips at every stage, invoices, payments, a settlement draft, savings, alerts and two trucks moving on the map. The sign-in screen lists everyone (owner, manager, accountant, fleet owner, platform admin) and the drivers' Employee IDs and PINs for the driver app at `/driver`. Nothing touches AWS, and everything resets when the API stops. Photos are kept in `.local/`.

## Deploying

Always use the `viking` AWS profile. The default profile points at another project's account.

```powershell
aws login --profile viking            # choose the "Viking-Prod" card in the browser; lasts 12 hours
```

The organization's region policy blocks CloudFormation in us-east-1, so only Mumbai is bootstrapped and the single stack creates the us-east-1 certificate and WAF through the ACM and WAF APIs (both allowed there).

The sign-in hands out keys that last about 15 minutes and are refreshed on demand. A deployment can take longer than that, so give CDK a profile that asks for fresh keys whenever it needs them, rather than exporting one set of keys (Git Bash shown; the account check stops you deploying into the wrong account):

```bash
# once: a profile that fetches fresh keys from the viking sign-in
printf '\n[profile viking-cdk]\nregion = ap-south-1\ncredential_process = aws configure export-credentials --profile viking --format process\n' >> ~/.aws/config

export AWS_PROFILE=viking-cdk
test "$(aws sts get-caller-identity --query Account --output text)" = "147053416259" && echo OK
cd infra
npx cdk bootstrap aws://147053416259/ap-south-1      # first time only
npx cdk deploy VikingPlatform --profile viking-cdk
```

Database migrations run automatically during every deployment (`MigrateOnDeploy` trigger); a failed migration fails the deployment. Migration files are append-only: never edit one that has been applied, add a new numbered file.

### After the first deployment

1. Create the first platform admin in Cognito (user pool `viking-users`), add them to the `platform-admin` group.
2. Onboard a company with `POST /v1/platform/tenants`; its admin receives a Cognito invitation email.

## Connecting GPS trackers

Fleet owners' trucks carry dedicated GPS hardware. Register each tracker on its truck (vehicle page, "Register tracker"): Viking returns a secret device token once, and stores only its hash. A tracker can only post positions for the truck it is registered to.

| Tracker type | How to connect |
|---|---|
| Speaks HTTP (OsmAnd protocol; also the Traccar Client phone app) | Server URL `https://api.viking.xolnet.in/gps/osmand?token=<token>`, device id = the registered device id |
| TCP protocols (GT06, Teltonika, Queclink, Coban, ...) | Run a [Traccar](https://www.traccar.org) server as the protocol gateway and enable JSON position forwarding to `https://api.viking.xolnet.in/gps/traccar?token=<token>` |
| Custom firmware / integrations | `POST https://api.viking.xolnet.in/gps/devices/<deviceId>/points` with header `x-device-token` and body `{ "points": [{ "ts", "lat", "lng", "speed", "heading", "accuracy" }] }` (up to 100 points, for offline back-fill) |

Each fix is stored for 90 days (DynamoDB, deduplicated on device time), the truck's latest position updates only when a newer fix arrives, and screens on the live map receive changes over a WebSocket within about a second. Positions older than 2 minutes show as delayed, older than 15 minutes as last known; fixes rougher than 200 m are flagged. Fixes from the future, older than 7 days, or at 0,0 are rejected.

### GPS connections (provider clouds)

Under **GPS connections** a company (or a fleet owner, for their own trucks) can connect any telematics source that is not a directly registered tracker:

- **Provider API, polled every minute**: truck makers' telematics such as Tata Motors Fleet Edge (request API access for your fleet from Tata), or a GPS vendor platform's live-location API. The API key is sealed with a public key inside the private network; only the poller, outside it, can open it.
- **Provider webhook**: the provider (or an AIS-140 gateway) posts each position to `https://api.viking.xolnet.in/gps/hooks/<connection id>?token=<token>`.

Each connection has a field mapping (where the truck identifier, latitude, longitude, time, speed and heading are in the provider's JSON), checked against a pasted sample before going live. Trucks are matched by registration number, chassis number or device id.

MQTT trackers through AWS IoT Core can be added once a device model needs it.

## Architecture rules (enforced by the code and templates)

- No NAT gateway, EC2, load balancer or interface endpoints. VPC Lambdas reach only RDS and, through free gateway endpoints, S3 and DynamoDB.
- The API connects to PostgreSQL as `viking_app` with IAM authentication (no stored password), TLS verified against the RDS CA.
- Every tenant table has row-level security forced on; composite foreign keys `(tenant_id, id)` prevent cross-tenant references.
- The audit log is append-only for the application and hash-chained; `GET /v1/audit` reports whether the chain is intact.
- External effects (Cognito invitations now; email, WhatsApp, Tally later) go through the transactional outbox → DynamoDB stream → non-VPC workers.
