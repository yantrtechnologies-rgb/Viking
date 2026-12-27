# Viking — Transportation ERP & Fleet Management SaaS

## Pre-development package (spec §33) — for approval before any code is written

Status: **DRAFT v0.1 — awaiting approval** · Date: 2026-12-21 · Working name: "Viking"

This document covers the twelve items the specification requires before implementation:
gaps and conflicts, clarification questions, third-party dependencies, architecture, ERD,
repository structure, module UI design, roadmap, AWS sizing and cost, acceptance criteria and risks.

---

## 0. AWS account finding (blocker — needs a decision)

Checked on 2026-12-21 with the AWS connection available to this workspace:

| Fact | Value |
|---|---|
| Organization owner | xolnettechnologies@gmail.com (management account `135975772741`) |
| Account currently connected | `569659729378` — "Future Unicorn" (member account) |
| What lives in it | **Superstar**: RDS `superstar-db`, bucket `superstar-media-…`, `xolnet-*` buckets, one VPC — all in `ap-southeast-2` (Sydney) |
| Region policy on it | A service control policy **denies every region except ap-southeast-2**. Mumbai (`ap-south-1`) and `us-east-1` are blocked. |
| Organization admin rights | Not available from this account (cannot list or create accounts) |

Consequences:

1. Deploying Viking into the connected account would mix it with Superstar — which you ruled out.
2. Even if mixing were acceptable, the spec's Mumbai region is blocked there, as is `us-east-1`
   (required for CloudFront certificates, WAF for CloudFront, and Route 53 / billing APIs).

**Recommended:** create a dedicated member account (e.g. "Viking-Prod", later "Viking-NonProd") in the
same organization. This gives hard isolation from Superstar: separate IAM, separate bill line, separate
budgets, separate blast radius. It has to be created from the management account, and needs:

- a unique root email (e.g. a `+viking` alias of an address you control),
- an SCP on the new account that allows `ap-south-1` plus `us-east-1` (global services),
- the AWS connector in this workspace pointed at the new account.

Nothing has been created or changed in AWS.

### Update — 2026-12-21 (later the same day)

- The AWS login is the **new AWS experience** (Builder ID, Google sign-in, "projects" in `settings.aws.com`),
  not a classic root-email account. "Future Unicorn" is a project; its home region was fixed to Sydney at sign-up.
- Creating a second project was refused ("Maximum number of projects reached").
- Decision taken: **upgrade to the paid plan** (done by the owner, no spend limit) and
  **activate advanced features**, then create a dedicated **Viking** member account with Mumbai enabled.
- **Domain decided: `viking.xolnet.in`**, hosted on AWS. The `xolnet.in` zone is served by
  `*.mydnsvault.com` name servers (outside AWS), so either individual records (app, API, certificate
  validation) are added at that DNS provider, or the `viking.xolnet.in` subdomain is delegated to a
  Route 53 hosted zone in the Viking account with four NS records. Delegation is recommended: one change
  at the provider, everything else automated. This answers Q2.

### AWS foundation as built — 2026-12-21

| Item | Value |
|---|---|
| Organization | `o-0wydmfmhfd`, management account `135975772741` (advanced features activated, paid plan, no spend limit) |
| Viking account | **Viking-Prod `147053416259`** — root email is the `+viking` Gmail alias; admin role `OrganizationAccountAccessRole` |
| Superstar account | Future Unicorn `569659729378` — untouched |
| Region policy | SCP `AdvancedModeRegionRestrictionSecurityControlPolicy` (`p-9jo6rubs`, attached at Root): `ap-south-1` added to allowed regions alongside `ap-southeast-2`; `us-east-1` allows global services only |
| Mumbai check | DynamoDB console in `ap-south-1` loads in Viking-Prod without a deny |
| DNS zone | Route 53 public hosted zone `viking.xolnet.in`, ID `Z08199293M5SCVHIJZS2Y`, in Viking-Prod |
| Name servers to delegate to | `ns-832.awsdns-40.net`, `ns-1978.awsdns-55.co.uk`, `ns-1158.awsdns-16.org`, `ns-33.awsdns-04.com` |

NS delegation: done 2026-12-21 in MilesWeb mPanel (Websites → xolnet.in → DNS Records), four NS
records for host `viking`; verified resolving via the MilesWeb name server and 8.8.8.8.

Access for tooling (2026-12-21): IAM role `VikingAdminAccess` (AdministratorAccess, trusted only by the
organization's account access manager) created in Viking-Prod and assigned to the owner's workforce user.
Local AWS CLI profile `viking` (region `ap-south-1`) is signed in to it; renew with
`aws login --profile viking`. The project `.mcp.json` pins the AWS MCP connection to that profile so
this workspace never targets the Superstar account.

Budget (2026-12-21): `viking-prod-monthly`, USD 175 per month (about ₹15,000 at ₹85.7/USD), email
alerts to the owner at 67% (≈₹10,000), 83% (≈₹12,500) and 100% (≈₹15,000) of actual spend, plus a
forecast-to-exceed alert. Alerts notify only; nothing is switched off.

Root password for the management account: set by the owner on 2026-12-21.

### Decision — fleet owners (vendors) inside a tenant, 2026-12-21

From a customer conversation: the transport company operates trucks that individuals and firms
hand over to it, leasing them under the company. The platform is therefore three-level:
platform → company (tenant) → fleet owner (vendor). Implemented in Phase 1:

- `fleet_owner` table per tenant (name, type, PAN, GSTIN, contact, status); `vehicle.owner_id`
  with a database rule that company-owned trucks have no owner and leased / third-party trucks must.
- Vendor-portal logins (`app_user.fleet_owner_id`, built-in `FLEET_OWNER` role), created only from
  the fleet owner record. Restrictive row-level security confines them to their own owner record and
  trucks and hides the company's customers, users and audit log, even if a broader role were granted.
- Deferred to the finance phase: lease terms, owner settlements / payouts, and vendor views of trips.

Phase 1 status: code complete and tested locally (29 tests, including deliberate-breakage checks of the
isolation rules). **Deployed 2026-12-22** to Viking-Prod as stack `VikingPlatform` (ap-south-1):

| Output | Value |
|---|---|
| API | https://api.viking.xolnet.in (health 200; unauthenticated 401) |
| Web | https://viking.xolnet.in (CloudFront + WAF `viking-web`; no web app uploaded yet, so 403) |
| Cognito user pool / web client | `ap-south-1_WtsF4mMzU` / `2arek1c24btvjpd5esijqgdu` |
| Database | RDS PostgreSQL 17, db.t4g.small, private; migrations 0001 and 0002 applied by the deploy trigger |
| Web bucket / distribution | `vikingplatform-webbucket12880f5b-atgot8r3qfgg` / `E250L032L06PXS` |

Verified after deployment: the API Lambda reaches PostgreSQL with IAM authentication and verified TLS,
row-level security applies (platform tenant list empty; unknown company refused).

Deployment notes: the first two attempts failed (Cognito client write attributes; a WAF description
character) and were cleaned up. The organization SCP blocks CloudFormation in us-east-1, so the CloudFront
certificate and WAF ACL are created from the Mumbai stack through the ACM and WAF APIs.

Platform admin login created 2026-12-22: the owner's Gmail address in user pool `ap-south-1_WtsF4mMzU`,
group `platform-admin`, status FORCE_CHANGE_PASSWORD (temporary password emailed by Cognito; it expires
after 7 days and can be re-sent with `admin-create-user --message-action RESEND`).

### Progress log

| Date | Delivered |
|---|---|
| 2026-12-22 | Web app live at https://viking.xolnet.in: Cognito sign-in (first-login password, TOTP codes, password reset), platform console (onboard / suspend companies), company workspace (overview, vehicles and documents, fleet owners with vendor logins, customers, people, roles matrix, audit trail), vendor portal (own trucks and trips only). CloudFront security headers (strict CSP, HSTS, frame denial). |
| 2026-12-22 | Phase 2 started: trip management (migration 0003). Booking with multi-stop routes and monthly trip numbers; assignment that refuses busy or off-road trucks, trucks with expired insurance / fitness / PUC / permit, busy crew, and people without the driver role; the full lifecycle from the spec with crew-only operational stages; vehicle status following the trip; timestamped history; fleet owners see trips on their trucks read-only. 48 automated tests. |

| 2026-12-22 | GPS tracking for hardware trackers (answer to Q4: fleet owners' trucks carry dedicated GPS devices; Tata trucks among them). Device registry with per-device tokens; ingestion for OsmAnd HTTP, Traccar forwarding (GT06, Teltonika and other TCP protocols) and Viking JSON; DynamoDB telemetry (90 days) and latest position; WebSocket live map with live / delayed / last-known labels. Verified live with a simulated tracker. |
| 2026-12-22 | Universal GPS connections: provider APIs polled every minute (Tata Fleet Edge preset, GPS vendor platforms) and provider webhooks (AIS-140 gateways, vendor platforms), with a field-mapping engine, a sample-payload preview, matching by registration / chassis / device id, and provider API keys sealed with a public key that only the poller can open. Fleet owners can connect their own accounts, limited to their trucks. |
| 2026-12-22 | Phase 3: goods on trips (HSN, declared value), loading with driver confirmation and photos, delivery with receiver name and photos, automatic shortage / excess / damage / refusal cases with an investigation workflow, proof of delivery verification that moves the trip to POD verified. Photos go straight to a private S3 bucket through signed links; evidence records are append-only. 87 tests. |
| 2026-12-23 | Many-to-many loading and unloading (migration 0007): goods tied to a pickup stop and a delivery stop; one loading split over several drops and several pickups feeding one drop; loading at a later pickup and delivering at an intermediate drop while on the road. Reconciliation across all loadings and deliveries of an item: damage and refusals at once, excess as soon as it appears, shortage only when the item's deliveries are complete or the trip is unloaded. Migration runner made independent of line endings. |
| 2026-12-23 | Phase 4 started: fuel and trip expenses (migration 0008). Offline-safe recording by the crew for their own truck only; approval by someone other than the recorder; fuel checks for review (duplicate receipt, more than the tank, odometer going back, low mileage by the full-to-full method, price away from recent fills, filled away from the truck's GPS position); approved odometer readings move the truck's odometer forward; mileage and cost per km per truck; trip margin (freight plus billable charges, less approved costs), not shown to fleet owners. 110 tests. |
| 2026-12-23 | GST invoicing (migration 0009). Billing settings with the GTA option chosen for the year (reverse charge 5%, forward charge 5% without credit, forward charge 18% with credit; rate editable), SAC 996791, prefix, PAN and bank. Drafts from trips with verified proof of delivery: one freight line per trip plus approved charges billable to the customer; CGST + SGST within the state or IGST across states, from the branch and customer GSTINs; reverse-charge tax stated but not collected; total rounded to the rupee; amount in Indian words. Issuing recalculates, takes the next number of the financial year (PREFIX/2627/0001, at most 16 characters, in date order), freezes supplier and customer details and moves trips to invoiced. Issued invoices cannot be edited or deleted, enforced in the database; cancelling needs a reason, frees the trips and never reuses the number. Printable tax invoice. Managers prepare drafts; accountants and the admin issue. 121 tests. |
| 2026-12-23 | Customer payments (migration 0010). Receipts (RCP/2627/0001) by NEFT, RTGS, IMPS, UPI, cheque or cash, with TDS deducted by the customer counted towards settlement; money settles the oldest invoices first unless split by hand; advances stay on account and are applied later; a bounced cheque is reversed with a reason and its invoices reopen. Credit notes against issued invoices with their own series (PFC/2627/0001), GST reduced in proportion, never more than is still due. Trips move to paid when their invoice is settled and back if a payment is reversed. Receivables by customer with ageing (not due, 1–30, 31–60, 61–90, over 90 days late), money on account and credit limits; warning when a new invoice would take a customer past the limit; printable customer statement with opening and closing balances. Payments, allocations and credit notes cannot be edited or deleted (database triggers); invoices with money against them cannot be cancelled. 132 tests. |
| 2026-12-23 | Fleet-owner lease settlements (migration 0011). Lease terms per owner: share of freight, fixed amount per trip, or monthly hire per truck (pro-rated by days); which costs paid by the company are charged back (fuel, and chosen expense types; never expenses billed to the customer or paid by the owner). Advances recorded once even if retried, deducted in the next settlement. Settlement drafts pick up every delivered trip, approved fuel and charged-back expense not yet settled; TDS under section 194C (1% individual, 2% others, 0% with the ten-trucks declaration, 20% without PAN; none under ₹30,000 a time and ₹1,00,000 a year), rounded to the rupee. Approval by someone other than the preparer, on the figures they saw (anything new sends it back); numbered LS/2627/0001 and frozen by database triggers; a negative balance is carried into the next settlement; payout recorded with mode and UTR; an approved settlement can be cancelled with a reason, releasing its items. Fleet owners see their own terms, advances and approved settlements, never drafts. Printable statement. 146 tests. To confirm with the company's CA: the TDS rules. |
| 2026-12-23 | Freight rate cards (migration 0012). Standard cards for all customers and contract cards per customer, with validity dates and archiving. Lanes from place to place (matched regardless of capitals and punctuation), optionally for one truck type, priced per trip, per tonne of goods or per kilometre on an agreed distance, with a minimum charge and a charge per extra delivery. A customer's card beats the standard card; a lane for the truck type beats one for any truck. New trips without a freight figure are priced automatically, and the booking form shows the rate before saving; a trip can be re-priced once its truck and goods weight are known, until it is invoiced. Each priced trip keeps how its freight was worked out, so later changes to a card do not alter it; fleet owners and crew do not see the workings or the cards. 155 tests. |
| 2026-12-23 | Tally connector (migration 0013). Ledger and voucher-type names per company, confirmed once before the first export. Exports for a period in Tally's XML import format: a ledgers file (customers under Sundry Debtors with GSTIN and state, fleet owners under Sundry Creditors with PAN) and a vouchers file: sales invoices (no output GST under reverse charge), credit notes against the invoice, receipts with TDS and bill-wise settlement (rest on account), advances to fleet owners, settlement journals (lorry hire, recoveries, TDS 194C) and payouts. Bank or cash ledger by payment mode. Each item is exported once unless the accountant asks to repeat; exports are kept as a permanent record, and anything cancelled or reversed after export is listed for manual correction in Tally. Phase 4 complete. 164 tests. |
| 2026-12-23 | Profitability and business dashboard (migration 0014, permission report:read for Company Admin, Accountant and Manager). Each delivered trip's contribution: freight plus charges billed on, less approved fuel, company-paid expenses and fleet-owner hire (from the settlement once settled, else estimated from the lease), plus fuel and expenses recovered from the owner. Monthly hire is charged to each leased truck. Reports by trip, truck, customer, lane and fleet owner for any period, with CSV download. Overview shows revenue, contribution, invoiced and collected against the previous period, money owed, trips that lost money, top customers and a list of what needs attention. Contribution is before wages, EMIs, insurance and office costs, which Viking does not hold. 172 tests. |
| 2026-12-23 | Scorecards, savings and ROI (migration 0015). Driver and truck scorecards built from visible factors (on-time delivery, claims accepted, goods without discrepancy, fuel fills without warnings; time on trips, mileage against expected, contribution margin), each with its measurement, score and rule; factors without data are left out. Savings baseline (fleet mileage before Viking) proposed by staff and approved by the company admin, versioned and locked once approved. Viking finds savings in the records: rejected fuel and expense claims, goods recovered, and months where a truck beat the baseline mileage (full tank to full tank). Each record backs one saving only; savings go estimated, validated, verified (by someone other than the validator) or rejected, and are never deleted. ROI calculator with cautious, expected and strong cases from the company's own last three months, saved scenarios, payback and return, printable to PDF. Phase 5 complete. 186 tests. |
| 2026-12-23 | Phase 6 security work. Cross-tenant suite (every route, another company's admin, real ids, table fingerprints) and generated role matrix (`docs/security/rbac-matrix.md`); two leaks fixed (fleet-owner advances answered for another company's id; trip status read the body before the permission check). Two-step sign-in required for admins, accountants and platform admins (Cognito trigger adds the claim; set-up screen with QR code). Live-map subscription, signed-link and concurrent-retry tests; upload links now sign the content type; retries that lose a race get the saved record. Dependency, secret and infrastructure scans clean (VPC flow logs, API access logs, GPS history backups added; accepted findings recorded). Load test scripts (`tests/load/`), restore drill runbook (`docs/runbooks/restore-drill.md`) and security review (`docs/security/phase6-security-review.md`). Load test and restore drill await the go-ahead. 204 tests. |
| 2026-12-22 | Invitation emails now link to https://viking.xolnet.in, with the steps for first sign-in; password-reset codes too. Resend invitation (new temporary password) for people who have not signed in: from People, and from the platform console for a company's administrators. Restore drill run: 29 minutes to a restored copy, counts matched (`docs/runbooks/restore-drill.md`). |
| 2026-12-22 | Geofences and alerts (migration 0016; permissions geofence:write, alert:read, alert:write for Company Admin and Manager). Circular geofences drawn on a map (depot, customer site, fuel station, checkpoint, no-go), shown on the live map. A checker inside the private network runs every minute over the GPS points received since its last run: arrival and departure (with a 50 m margin against GPS jitter, imprecise fixes ignored), speeding (one alert per burst), long stops away from known places, and trucks loaded or on the road that stop reporting. Alerts link to the trip, are stored once even if re-run, and are acknowledged with a note in an inbox; they cannot be deleted or reopened. Company settings for each threshold, or off. 219 tests. |
| 2026-12-22 | Driver app, first version (answers: Q7 = Employee ID + PIN; delivery = installable web app first). Office adds a driver or helper on People with an Employee ID and sees a 6-digit PIN once (random, never an easy one); New PIN replaces it, frees the login from its old phone and lifts a lock (migration 0017). Sign-in uses Cognito's custom challenge: the PIN hash sits in its own encrypted table, the login is tied to the first phone that signs in, five wrong PINs lock it for 30 minutes, and roles that handle money or users cannot be given to PIN logins. The app at /driver installs to the home screen, opens without signal, lists the driver's own trips, moves each through its stages with one button (location saved; steps taken without signal are kept on the phone and sent later, still checked by the server), gives directions to each stop, and reuses the goods, delivery photos, fuel and expense forms. 235 tests. |
| 2026-12-22 | Phone GPS from the driver app, for trucks without a working tracker. While a trip is under way and the app is open, the phone's position is collected (every 20 s or 100 m), kept on the phone without signal, and sent every 30 s to the trip's own endpoint; only the trip's crew can send, only for that trip's truck. Points are stored like a tracker's (marked as phone), so the live map, trails and alerts use them. A tracker that reported in the last 10 minutes wins and the phone stops sending. Option to keep the screen on, since a web app cannot read the location with the screen off. 239 tests. |
| 2026-12-22 | Detention charges. A rate card can set free waiting hours and a charge per day; the waiting at loading (truck arrived to loaded) and at unloading (reached to unloaded) is worked out from the trip's own stage times, and each day or part day beyond the free hours goes on the invoice as its own line (with the other billable charges). The trip page shows the waiting and the charge; accounts can waive it with a reason, or charge it again, until the trip is invoiced. Stage moves sent late from a phone without signal now keep the time they happened (not in the future, at most a week back, never before the previous stage), so waiting is measured fairly. 247 tests. |
| 2026-12-22 | Demo data and a full walk-through. The app now runs on a laptop with a demo company loaded (see the README), and every screen was checked as each kind of user and in the driver app. Fixed from that: maps drew no streets on the live site, because the map's worker file was never shipped (and the site's security policy blocked it); the same policy blocked the driver app's offline service worker; profitability now counts detention the customer owes as revenue; fleet owners see each trip's route where the customer would be; overview figures line up on narrower screens. 248 tests. |
| 2026-12-22 | Printable credit note: each credit note opens as its own document (from the invoice it corrects), with the supplier and customer details frozen on that invoice, the reason, SAC, the GST reduced (CGST and SGST, or IGST, and the reverse-charge wording when it applies) and the amount in words, ready to print or save as PDF. Bulk lane import on rate cards: save the rate sheet as CSV from Excel, or paste the cells; the first row names the columns, and amounts such as ₹1,850 or 46,000/- are understood. Every row is checked and shown before anything is saved (new lane, a price change against what the card has now, or what is wrong with the line); lanes already on the card get the new price, all in one step, up to 500 at a time. 253 tests. |
| 2026-12-23 | Vehicle maintenance (migration 0019; permission maintenance:write for Company Admin and Manager). Service intervals per truck by distance, days or both (general service, engine oil, brakes, tyres, battery and others), due at whichever comes first, shown as overdue, due soon (15 days or 1,000 km) or not recorded. Workshop visits with workshop, odometer, parts and labour cost and bill number; a truck in the workshop is kept off trips until its last visit is closed or cancelled, a small job done on the way keeps it running, and a truck on a trip cannot be taken off the road. Closing a visit restarts that service's interval and moves the odometer forward; closed and cancelled visits cannot be changed or deleted (database trigger). Maintenance page with services due, trucks in the workshop, past visits and the month's spend; each truck's page shows its intervals, visits, and its last 12 months of cost and days off the road. Not shown to fleet owners. 266 tests. |
| 2026-12-23 | Customer tracking links (migration 0020). From a trip, a manager creates a link that works for 1 to 30 days and sends it (copy, or WhatsApp); the customer opens it on a phone without an account and sees the transporter, consignment number, stage in plain words (truck assigned, loading, on the way, at the delivery point, delivered), the truck number, the stops with times, the goods, and the truck's position on a map, the last only while the goods are on the truck and the position is under 6 hours old. Freight, values, crew and internal IDs are never sent. The link holds a 32-character random token and only its hash is stored; it can be withdrawn at any time, stops working when it expires or the company is suspended, and the office sees how often it was opened. The public address has its own rate limit (10 a second) so it can never use up the signed-in app's capacity, and the site's referrer policy keeps the token out of other sites' logs. 270 tests. |
| 2026-12-23 | Approvals inbox. One page, and a count beside Inbox in the menu, listing what is waiting on the signed-in person: fuel and expenses to approve, deliveries to verify, goods discrepancies, delivered trips not yet invoiced, draft invoices, fleet-owner settlements to approve or pay, savings to verify, open alerts, and truck papers or services that are due. Each group appears only for those whose permissions let them act on it, and nobody is asked to approve their own entries, the same rule the approving pages enforce. No new tables. 275 tests. |
| 2026-12-23 | Places by name and routes to follow (migration 0021). Geofences are added by typing a place name and picking it, with plain size choices (small yard, factory, port or industrial area); coordinates are only an optional fallback. A new Routes page plans a route: pick where a trip starts and ends (the company's own places come first), optionally towns on the way, and the map shows up to three truck routes with distance, time and main highway; the owner picks one, names it and chooses how far off it a truck may go (500 m to 5 km). A trip can then be given a route to follow, and the minute checker raises an "Off the planned route" alert after two precise GPS fixes in a row outside that distance (detours into known places are ignored). Place search and route planning use Amazon Location through a small separate function outside the private network, open only to signed-in office users and rate-limited; the local demo uses an offline stand-in. Before every paid lookup the function asks the business API, with the caller's own token, whether they may edit geofences and whether their company is under its daily cap (3,000 search suggestions, 500 place lookups, 500 route searches); anything but a clear yes refuses the lookup. 288 tests. |
| 2026-12-23 | Deployed the sidebar fix, approvals inbox, place search, routes to follow and the daily cap (migration 0021 applied; place-search function live outside the private network, sign-in required). Tyres (migration 0022; uses maintenance:write). Each tyre is recorded once by its serial number with brand, size, price and expected life. It is fitted to a truck and wheel (one tyre per wheel), runs with that truck's odometer, and its distance is added up when it comes off, to stock, to the retreader or to scrap. Tread checks flag 3 mm or less; a tyre is shown as wearing out at 90% of its expected life and past it beyond that. A retread starts a new life and adds to the tyre's cost. Scrapped tyres and all history are closed records (database trigger, append-only events). Tyres page with what needs attention, on trucks, in stock, away for retreading, scrapped, and cost for each km by brand; each truck's page lists its tyres by wheel. Not shown to fleet owners. 300 tests. |
| 2026-12-23 | Deployed tyres (migration 0022 applied). Staff attendance and leave (migration 0023; permissions attendance:self for all staff roles, attendance:read for Company Admin, Manager and Accountant, attendance:write for Company Admin and Manager). Each person checks in and out once a day on a My attendance page, asks for casual, sick, earned or unpaid leave, and sees the days left for the year (12, 12 and 15 by default; the company can change them). A request counts every day from first to last except Sundays, cannot overlap another, and cannot exceed the balance unless unpaid. Managers see everyone by day, correct attendance for the last 45 days, decide leave (never their own; enforced in the database too) and see a month summary of days worked. Approved leave shows on the person's attendance at once; cancelled before it starts, the days and balance come back. Leave waiting for a decision appears in the approvals inbox. Not available to fleet owners. 309 tests. |
| 2026-12-23 | Deployed attendance and leave (migration 0023 applied). Revenue protection (migration 0024; leakage:read for Company Admin, Manager and Accountant, leakage:write for Company Admin and Accountant). A check looks back 180 days for earned money not billed: a delivered trip still off any invoice 7 days after its proof of delivery was verified, a trip closed without an invoice, a delivered trip with no freight amount, an approved billable charge missing from the trip's invoice, and detention due under the rate card but missing from the invoice. Each case is raised once and moves identified, confirmed, recovered (with the amount and how), or is dismissed with a reason and never raised again. Cases whose cause is put right, such as the trip being invoiced, are closed by the check itself and marked as such. Recovered and dismissed cases are closed records (database trigger). The check runs for every company at 06:00 India time from the existing minute checker, and whenever the page is opened or Check now is pressed. Revenue protection page with the pipeline in rupees; newly found cases appear in the approvals inbox. Not available to fleet owners. 312 tests. |
| 2026-12-24 | Deployed revenue protection (migration 0024 applied; the first 06:00 check ran on the live site). Driver app: an Attendance today card above the trips with one Check in or Check out button, and a Leave screen with the days left, a short request form and the driver's own requests. Approvals inbox: fitted tyres with low tread, past their expected life or wearing out now wait as Tyres to change for whoever holds maintenance:write. No new tables. 312 tests. |
| 2026-12-24 | Deployed driver attendance and tyre warnings. Quotations (migration 0025; quote:read for Company Admin, Manager and Accountant, quote:write for Company Admin and Manager). A quotation is numbered QTN-yymm-nnnn, priced from the customer's rate card or by hand, valid until a date, and moves not sent, sent, accepted, then booked as a trip at the quoted price (needs trip:write as well), or declined with a reason. One trip per quotation; an out-of-date quotation must have its date extended first. Credit position per customer: unpaid issued invoices plus work not yet invoiced against the credit limit, shown when quoting and booking as a warning, not a block. Quotations page. Still unbuilt from the spec's screen list: recurring booking templates, inventory (products, warehouses, stock ledger), customer portal beyond tracking links, driver breakdown and SOS, notification rules, platform plans and usage. 316 tests. |
| 2026-12-24 | Driver SOS and breakdown (migration 0026 adds the two alert kinds; uses trip:progress). On a trip under way the crew can report a breakdown with a note, or press and hold SOS for two seconds; a short tap does nothing, and a repeat within five minutes is the same alarm. Each reaches the office as an open alert with the driver's name and phone, truck, trip and location when the phone gives one, and waits in the approvals inbox. While an SOS is open, a red banner shows on every office page for people who can see alerts. Both need signal; the driver is told to call if it is not sent. 318 tests. |
| 2026-12-24 | Deployed quotations and SOS. WhatsApp alerts (migration 0027; notification:write for Company Admin, reading with alert:read). A rule names the kinds of alert, the people told at once and, optionally, the people told if the alert is still unanswered after 5 to 720 minutes. A rule covers only alerts raised after it was last changed and under an hour old, each person gets one message per alert, and a company sends at most 200 messages a day. An SOS or breakdown queues its messages in the same transaction; other alerts within a minute. Sending is a new worker outside the VPC on the outbox stream, using AWS End User Messaging Social in Mumbai with one approved template (`viking_alert`, three blanks: company, what happened, truck); it writes the result next to the event and the page shows sent, sending, not delivered or not sent. **Shipped disabled:** `whatsappPhoneNumberId` in infra/cdk.json is empty until the number is registered with WhatsApp, so nothing is sent and nothing is shown as sent. Steps for the owner: remove the number from the WhatsApp phone app if it is used there, link a Meta business account in the AWS End User Messaging console (Mumbai), verify the number by SMS or call, create the `viking_alert` utility template and wait for Meta's approval, then put the phone number id in cdk.json and deploy. Still unbuilt: recurring booking templates, inventory, customer portal beyond tracking links, platform plans and usage. 325 tests. |
| 2026-12-24 | Regular bookings (migration 0028; reading with trip:read, changing with trip:write). A regular booking holds the customer, goods, freight, the places in order, the days of the week, the start time and a first and optional last day. The minute checker books today's trip for each one every quarter of an hour (India date), once per booking per day (unique index on the trip), as a normal booked trip with the planned start set; an inactive customer or a switched-off booking is skipped. A day up to 14 days ahead can be booked by hand, also once. Regular bookings page. Still unbuilt: inventory, customer portal beyond tracking links, platform plans and usage, trips kanban and calendar. 330 tests. |
| 2026-12-24 | Deployed WhatsApp alerts and regular bookings. Stock (migration 0029; inventory:read for Company Admin, Manager and Accountant, inventory:write and inventory:approve for Company Admin and Manager). Stores belong to a branch; items have a code, a unit and an optional reorder level. Every movement is a line in an append-only stock ledger (the application role can only insert) carrying the balance after it; a balance row per store, item and owner is updated under a row lock and can never go below zero, so two people cannot both take the last unit. Receive (with unit cost), issue (optionally to a truck or trip) and move between stores (both halves in one transaction); each form carries a key so a repeat is recorded once. Company stock is valued at weighted average cost; goods held for a customer (G12 custody) are counted but never valued. A stock count that differs from the books waits for someone else to approve, then posts a correction to what was counted; a rejection needs a reason. Low stock looks at all stores together. Stock page with history per item. Not built: storage locations inside a store, reservations, batches, barcode scanning, low-stock items in the inbox. Still unbuilt: customer portal beyond tracking links, platform plans and usage, trips kanban and calendar. 342 tests. |
| 2026-12-24 | Trips board and calendar (no server change). The Trips page has three views for office users: the list; a board with six columns (needs a truck, truck assigned, loading, on the road, unloading, to invoice); and a week calendar by planned start in India time, with booked trips that have no planned start named below it. Cards open the trip; stages are still changed on the trip itself, not by dragging. Both views use the latest 300 trips. Still unbuilt: customer portal beyond tracking links, platform plans and usage. 342 tests. |
| 2026-12-24 | Deployed stock and the trips board and calendar. Platform plans and usage (migration 0030; platform administrator only). A plan has a name, a truck allowance and a monthly price; the plan table has no company column and a database policy that lets only the platform administrator read or write it. Putting a company on a plan copies the plan's truck allowance to the company, and changing a plan's allowance changes it for every company on that plan (trucks already added stay). Usage for a chosen India-time month, per company: trucks against the allowance (nearly full at 90%), people, trips booked, invoices issued and their amount, WhatsApp messages and map lookups, read inside each company's own scope and returned as counts only. Plans and usage page. Viking records the price; it does not bill the company or take payment. Still unbuilt: customer portal beyond tracking links. 347 tests. |
| 2026-12-24 | Customer page (migration 0031; creating and withdrawing with customer:write, viewing the list with customer:read). From the Customers page the office creates a link for one customer that works for 7 to 90 days; the customer opens it without an account and sees their consignments under way (stage in plain words, places, goods, truck number), what was delivered in the last 60 days, and their unpaid invoices with the balance, due date and what is overdue. Freight per trip, costs, crew, internal ids and other customers are never sent. Same safeguards as tracking links: a 32-character random token of which only the hash is stored, shown once, withdrawable, dead on expiry or when the company is suspended, an open count for the office, and its own rate limit (5 a second). This is a link, not a login: anyone holding it can open it, which the office is told when creating one. A customer login with its own password was not built. Every screen in the spec's list now has a first version. 351 tests. |

| 2026-12-25 | Side menu grouped under headings. Demo company "Mahanadi Roadlines (Demo)" loaded on the live site. Viking's emails now come from viking@xolnet.in (SES production access granted 26 December). |
| 2026-12-26 | In-app Help guide with screenshots. WhatsApp number linked and the alert template approved; a test message was received. Total weight on goods for per-tonne pricing. Driver app packaged for Android (signed) and prepared for iOS. Privacy policy published at /privacy. |
| 2026-12-27 | Telematics programme (plan and progress in `docs/telematics/01-discovery-and-design.md`; migrations 0032 to 0041): provider adapters and a simulated provider, tracker inventory and stock, consent to share a truck's position, vehicle data (odometer, fuel, engine), truck status on the live map with filters, grouping and playback, a trip's journey from GPS, visits to marked places, drawn boundaries, eight new alert kinds with urgency, closing and email, fuel from the tracker, the GPS check before billing, plan extras and limits, signed webhooks, eleven alarms, a Platform health page and an operations runbook. All live. |
| 2026-12-27 | Load test on the live site with a throwaway company: clean at 50 trucks reporting every 10 seconds; at 200 the account's limit of 10 Lambda functions at once was reached. AWS has been asked to raise it to 1,000 (case 179837454600138). Dependency scan: no known vulnerabilities. |

GPS: Tata factory telematics need API access from Tata Motors (Fleet Edge) for the fleet; the connection is ready to configure once that is granted.

Remaining roadmap: Play Store / App Store builds of the driver app (needs Q8: store accounts), alert notifications by WhatsApp/SMS/email (needs Q9: providers), load test (needs the Load Test company), pilot and UAT with the first company, then smaller items (TDS certificates).

Open items: architecture questions Q3–Q8 (owner).

---

## 1. Requirement review — gaps, conflicts and decisions proposed

| # | Issue found in the spec | Proposed resolution |
|---|---|---|
| G1 | **VPC Lambdas without NAT cannot reach SQS, SES, Cognito, Secrets Manager or EventBridge** (no free gateway endpoint for these; interface endpoints cost roughly ₹650+/month each). | Use only the two free gateway endpoints. VPC Lambdas authenticate to PostgreSQL with **IAM database authentication** (token is signed locally — no network call, no Secrets Manager). For async handoff they write to a **DynamoDB outbox table** through the free gateway endpoint; **DynamoDB Streams** triggers non-VPC Lambdas that call SES, SQS, Location, WhatsApp, Tally. This is the transactional-outbox pattern and satisfies "no lost or duplicated transactions". |
| G2 | Outbox must be atomic with the PostgreSQL transaction, but DynamoDB is a different store. | Outbox row is written **in PostgreSQL inside the business transaction**; a relay step in the same Lambda (and a 1-minute sweeper) copies unsent rows to the DynamoDB outbox with a conditional write keyed by event ID. Consumers are idempotent. |
| G3 | "NestJS **or** lightweight handlers". NestJS cold starts on Lambda are 1–2 s+ and conflict with the P95 < 1 s target. | **Lightweight handlers** (Hono router + Zod validation + zod-openapi) around plain TypeScript domain modules. OpenAPI/Swagger is generated from the Zod schemas. |
| G4 | "Prisma **or** Drizzle". Prisma's engine adds bundle size and cold-start cost; PostGIS support is weak. | **Drizzle ORM** + `postgres.js`, one connection per Lambda container, reserved concurrency cap. Drizzle Kit migrations. RDS Proxy only if load tests show exhaustion. |
| G5 | Tenant isolation is required "across all databases" but the mechanism is not specified. | Shared schema, `tenant_id` on every table, **PostgreSQL Row-Level Security** enforced with `SET LOCAL app.tenant_id` per transaction, plus composite foreign keys `(tenant_id, id)` so a row can never reference another tenant's row. DynamoDB keys are tenant-prefixed; S3 keys are tenant-prefixed and only reachable by signed URL. |
| G6 | GPS write volume vs. WebSocket cost: 2.16 M points/month fanned out to every open dashboard is where the ₹1,800 WebSocket line can grow. | Managers subscribe per tenant/viewport; broadcasts are coalesced (latest position per vehicle, max one message per vehicle per 5 s per connection, batched into one frame). |
| G7 | "Reverse geocoding must not be called for every update" but "current address" must be shown. | Address is resolved on demand (marker click, stop events, POD, fuel entry) and cached by geohash-7 cell. |
| G8 | iOS background location: Apple may reject or throttle continuous tracking; Android OEM battery managers (Xiaomi, Oppo, Vivo, Realme) kill background services. | Foreground service with persistent notification on Android, "Always" permission + significant-change fallback on iOS, in-app OEM battery-whitelist guidance, and "last heard" staleness shown on the map. Dedicated GPS hardware remains the fallback for vehicles where phones are unreliable. |
| G9 | Statutory items (GST on GTA services, RCM, e-invoicing, e-way bill) change. Rates were restructured in September 2025. | All tax rates and rules are tenant configuration, not code. **A chartered accountant must validate the rule set before go-live** (spec §16 already requires this). E-invoice IRN and e-way bill need a GSP/ASP provider — a paid third party. |
| G10 | Cognito "₹0" assumes email/TOTP MFA. SMS OTP is billed per message and needs DLT registration in India. | Default MFA = TOTP for staff; drivers log in with phone number + OTP only if you accept SMS cost, otherwise employee ID + PIN with device binding. **Needs your decision (Q7).** |
| G11 | "Do not build dummy dashboards or simulated integrations" vs. integrations that need credentials you have not supplied yet (WhatsApp, SMS, payment gateway, e-invoice GSP, Tally). | Each integration is built behind a port/adapter interface and is shipped **disabled until real credentials are configured**. No fake success responses. |
| G12 | Customer-owned cargo vs. company stock (spec §10) needs separate ledgers. | `stock_ledger.ownership` = `COMPANY` or `CUSTODY`, with custody stock excluded from valuation and from company P&L. |
| G13 | Savings dashboard must avoid double counting and use an approved baseline. | Each savings entry has a single category, a source record (trip, fuel txn, claim, invoice) and a status `ESTIMATED → VALIDATED → VERIFIED`. A source record can back only one entry (unique constraint). Baselines are versioned and approved by the Company Admin; comparisons are normalised per km. |
| G14 | The scope (26 deliverables, web + two mobile apps + Tally connector) is a multi-month programme, not a single delivery. | Built and accepted **phase by phase** per §31, each phase with working frontend, backend, migrations and tests. See roadmap in §8. |
| G15 | Single-AZ RDS means a zone failure stops business APIs (GPS ingestion on DynamoDB keeps working). | Accepted initially per spec; mobile apps queue offline; documented RTO ≈ 30–60 min via point-in-time restore. Multi-AZ is a config flag. |

---

## 2. Business clarification questions

Answers to **Q1–Q8 are needed before Phase 1 starts**; the rest can wait until their phase.

| # | Question | Why it matters |
|---|---|---|
| Q1 | Which AWS account do we use? (see §0) | Blocks all infrastructure work. |
| Q2 | Product/brand name and domain (e.g. `app.<domain>`, `track.<domain>`)? Is the domain already in Route 53 or elsewhere? | DNS, certificates, email sender identity. |
| Q3 | Who is the first tenant (the 50-truck company)? Own trucks only, or third-party/market vehicles too? | Vendor settlement and trip costing design. |
| Q4 | Tracking source at launch: driver smartphones only, or do the trucks already have GPS devices? Which make/model/protocol? | Decides whether IoT Core is in Phase 2 or deferred. |
| Q5 | Exact TallyPrime version/release, single- or multi-user, and is Tally on a local PC or a cloud/RDP host? | Connector design (XML over HTTP port 9000 vs. file exchange). |
| Q6 | Which system is the source of truth for ledgers and invoices — Viking or Tally? | Proposed: Viking owns invoices, receipts and trip expenses; Tally owns chart of accounts and final books. |
| Q7 | Driver login method: phone OTP (SMS cost + DLT registration) or employee ID + PIN? | **Answered 2026-12-22: Employee ID + PIN, tied to one phone.** |
| Q8 | Do you have Apple Developer (₹8,700/yr approx.) and Google Play Console accounts, under which legal entity? | Mobile build signing and store listing. |
| Q9 | WhatsApp Business API provider (Meta Cloud API direct, or a BSP such as Gupshup/Interakt)? SMS provider? | **Answered 2026-12-24: WhatsApp from the owner's number through AWS End User Messaging; the number still has to be registered with WhatsApp. No SMS provider chosen.** |
| Q10 | Payment gateway (Razorpay, PayU, Cashfree)? | Invoice payment links. |
| Q11 | Is the first tenant above the e-invoicing turnover threshold? Is e-way bill generation in scope? | GSP integration is a paid dependency. |
| Q12 | Typical freight model today: per trip, per tonne, per km, or contract rate cards? | Freight engine defaults. |
| Q13 | Fuel: cash/UPI by drivers, fuel cards (which issuer), or own pump/bowser? | Fuel module flows and anomaly rules. |
| Q14 | Subscription model for the SaaS: per truck per month? Plans and limits? | Super-admin billing module. |
| Q15 | Data retention expectations for GPS history, photos and financial records? | S3 lifecycle and DynamoDB TTL. Proposed: GPS 90 days hot + 3 years archive; financial records 8 years. |
| Q16 | Is employee consent for location tracking covered in employment terms? | DPDP Act 2023 compliance — consent notice and purpose limitation in the app. |
| Q17 | Languages at launch: English, Hindi, Odia — who supplies/reviews Hindi and Odia translations? | Driver-app usability. |

---

## 3. Third-party dependencies requiring credentials, licences or hardware

| Dependency | Needed for | Owner | Cost outside AWS |
|---|---|---|---|
| Dedicated AWS account + domain | Everything | You | Domain renewal |
| Apple Developer Program, Google Play Console | Mobile distribution | You | Annual / one-time fee |
| Firebase Cloud Messaging + APNs key | Push notifications | You (free tier) | None |
| TallyPrime licence + a Windows PC that stays on | Accounting sync | Tenant | Existing licence |
| WhatsApp Business API, SMS gateway + DLT templates | Alerts, invoice sharing | You/tenant | Per message |
| Payment gateway merchant account | Online collections | Tenant | Per transaction |
| E-invoice / e-way bill GSP | Statutory documents | Tenant | Per document / subscription |
| GPS trackers, fuel sensors, SIMs (optional) | Hardware telemetry | Tenant | Hardware + SIM |
| Chartered accountant review | Tax rule validation | Tenant | Professional fee |
| GitHub organization/repository | Source and CI/CD | You | Free/Team plan |

---

## 4. Architecture

Your diagram (`Architecture.png`) is adopted as the baseline. The refinements are the VPC split,
the outbox path and the real-time fan-out.

```mermaid
flowchart TB
  subgraph Clients
    WEB[React web app<br/>admin, manager, accountant, customer]
    MOB[React Native app<br/>driver, helper, manager]
    HW[GPS hardware / fuel sensors<br/>optional]
    TALLY[Tally local agent<br/>Windows service, outbound HTTPS only]
  end

  subgraph Edge
    CF[CloudFront + WAF]
    S3WEB[(S3 web bundle)]
    COG[Cognito user pool<br/>MFA, custom claims: tenant, role]
  end

  subgraph API
    HTTP[API Gateway HTTP API<br/>JWT authorizer, throttling]
    WS[API Gateway WebSocket API]
    IOT[IoT Core<br/>optional]
  end

  subgraph NonVPC[Lambda ARM64 - outside VPC]
    GPSIN[gps-ingest]
    WSFAN[ws-connect / ws-broadcast]
    INTEG[integrations: SES, push, WhatsApp,<br/>Location, payment, Tally sync API]
    JOBS[schedulers, report + PDF workers,<br/>geofence + anomaly evaluators]
  end

  subgraph VPC[Private VPC - no NAT, no internet]
    CORE[core-api Lambdas:<br/>tenancy, RBAC, fleet, trips, cargo,<br/>inventory, fuel, maintenance, finance]
    RDS[(RDS PostgreSQL + PostGIS<br/>private subnets, RLS)]
    GWE[Gateway endpoints:<br/>S3 + DynamoDB - free]
  end

  subgraph Data
    DDB[(DynamoDB on-demand<br/>telemetry, latest position, ws connections,<br/>geofence state, outbox, idempotency)]
    S3D[(S3 documents, photos, invoices,<br/>GPS archive - SSE-KMS, lifecycle)]
    SQS[[SQS + DLQs]]
    EVB[[EventBridge schedules]]
  end

  WEB --> CF --> S3WEB
  WEB & MOB -->|HTTPS + JWT| HTTP
  WEB <-->|WSS + token| WS
  WEB & MOB -.sign in.-> COG
  MOB -->|signed URL PUT| S3D
  HW --> IOT --> GPSIN
  TALLY -->|poll + ack, scoped token| HTTP

  HTTP --> GPSIN --> DDB
  HTTP --> CORE --> RDS
  HTTP --> INTEG
  WS --> WSFAN
  DDB -- Streams: position change --> WSFAN --> WS
  DDB -- Streams: position change --> JOBS
  CORE --> GWE --> DDB
  GWE --> S3D
  DDB -- Streams: outbox --> INTEG
  INTEG --> SQS --> JOBS
  EVB --> JOBS
  JOBS -->|invoke| CORE
```

Key design rules:

- **Two Lambda groups.** VPC group talks only to RDS, S3 and DynamoDB (through free gateway endpoints).
  Non-VPC group talks to everything else. Neither group needs a NAT Gateway.
- **Non-VPC code never opens a database connection.** When a worker needs relational data it invokes a
  core-api Lambda (direct Lambda invoke works from outside the VPC into a VPC function).
- **GPS path never touches PostgreSQL**: `gps-ingest` validates the JWT claims, de-duplicates on
  `(vehicle, device timestamp)` with a conditional put, updates the latest-position item, and returns.
  Batches of up to 50 points per request are accepted (offline sync).
- **Real time**: DynamoDB Streams on the latest-position table drives WebSocket broadcast and the
  geofence/overspeed/stoppage evaluators. Target: ingestion-to-dashboard under 5 s P95.
- **Staleness is explicit**: every position carries device time, server time, accuracy and source
  (`PHONE`, `DEVICE`, `MANUAL`). The UI renders live / delayed / stale / last-known distinctly.
- **Authorization** is enforced in a shared middleware in every handler: JWT → tenant → role →
  permission → row scope (branch, own trips). The frontend only hides what the backend already denies.

### DynamoDB tables

| Table | PK | SK | Notes |
|---|---|---|---|
| `telemetry` | `T#<tenant>#V#<vehicle>#D#<yyyymmdd>` | `<deviceTs>#<seq>` | TTL 90 days; daily export to S3 Parquet (zstd) |
| `vehicle_state` | `T#<tenant>` | `V#<vehicle>` | Latest position, motion state, trip, ETA; stream enabled |
| `ws_connections` | `T#<tenant>` | `C#<connectionId>` | Role, allowed branches, viewport; TTL 2 h |
| `geofence_state` | `T#<tenant>#V#<vehicle>` | `G#<geofence>` | Inside/outside, entered at |
| `outbox` | `T#<tenant>` | `E#<eventId>` | Stream → integrations; TTL 7 days |
| `idempotency` | `T#<tenant>#K#<key>` | — | Request hash + response; TTL 24 h |
| `alert_dedup` | `T#<tenant>#<rule>#<subject>` | — | Throttling window; TTL |

---

## 5. Database ERD (PostgreSQL)

Every table carries `id uuid`, `tenant_id`, `created_at`, `created_by`, `updated_at`, `version`
(optimistic lock) and, where deletion is allowed at all, `deleted_at`. Financial and evidence tables
are append-only: corrections are reversal rows, never updates. The full column-level schema is delivered
as Drizzle migrations in Phase 1; the diagram shows entities and relationships.

```mermaid
erDiagram
  TENANT ||--o{ BRANCH : has
  TENANT ||--o{ APP_USER : has
  TENANT ||--o{ ROLE : defines
  TENANT ||--|| TENANT_SUBSCRIPTION : on
  SUBSCRIPTION_PLAN ||--o{ TENANT_SUBSCRIPTION : priced_by
  ROLE ||--o{ ROLE_PERMISSION : grants
  PERMISSION ||--o{ ROLE_PERMISSION : in
  APP_USER ||--o{ USER_ROLE : holds
  ROLE ||--o{ USER_ROLE : assigned
  APP_USER ||--o| EMPLOYEE : is
  BRANCH ||--o{ EMPLOYEE : employs
  BRANCH ||--o{ WAREHOUSE : operates
  EMPLOYEE ||--o{ EMPLOYEE_DOCUMENT : holds
  EMPLOYEE ||--o{ ATTENDANCE : logs
  EMPLOYEE ||--o{ LEAVE_REQUEST : requests

  BRANCH ||--o{ VEHICLE : bases
  VEHICLE ||--o{ VEHICLE_DOCUMENT : has
  VEHICLE ||--o{ VEHICLE_ASSIGNMENT : crewed_by
  EMPLOYEE ||--o{ VEHICLE_ASSIGNMENT : on
  VEHICLE ||--o{ TRACKING_DEVICE : fitted
  VEHICLE ||--o{ MAINTENANCE_SCHEDULE : planned
  VEHICLE ||--o{ MAINTENANCE_ORDER : serviced
  VEHICLE ||--o{ INCIDENT : suffers
  VEHICLE ||--o{ TYRE : mounts
  VENDOR ||--o{ MAINTENANCE_ORDER : performs

  CUSTOMER ||--o{ CUSTOMER_ADDRESS : has
  CUSTOMER ||--o{ FREIGHT_CONTRACT : agrees
  FREIGHT_CONTRACT ||--o{ RATE_CARD_LINE : prices
  CUSTOMER ||--o{ QUOTATION : receives
  CUSTOMER ||--o{ BOOKING : places
  QUOTATION ||--o| BOOKING : becomes
  BOOKING ||--o{ CONSIGNMENT : contains
  CONSIGNMENT ||--o{ CONSIGNMENT_ITEM : lists
  PRODUCT ||--o{ CONSIGNMENT_ITEM : of

  TRIP ||--o{ TRIP_STOP : visits
  TRIP ||--o{ TRIP_CONSIGNMENT : carries
  CONSIGNMENT ||--o{ TRIP_CONSIGNMENT : moved_on
  VEHICLE ||--o{ TRIP : runs
  EMPLOYEE ||--o{ TRIP_CREW : crews
  TRIP ||--o{ TRIP_CREW : has
  TRIP ||--o{ TRIP_STATUS_HISTORY : audited
  TRIP ||--o{ GEOFENCE_EVENT : raises
  GEOFENCE ||--o{ GEOFENCE_EVENT : at
  TRIP ||--o{ EXPENSE : incurs
  TRIP ||--o{ FUEL_TRANSACTION : fuels
  VEHICLE ||--o{ FUEL_TRANSACTION : consumes
  VENDOR ||--o{ FUEL_TRANSACTION : sells
  FUEL_TRANSACTION ||--o{ ANOMALY_CASE : flags

  TRIP_STOP ||--o{ LOADING_RECORD : at
  LOADING_RECORD ||--o{ LOADING_ITEM : lists
  TRIP_STOP ||--o{ UNLOADING_RECORD : at
  UNLOADING_RECORD ||--o{ UNLOADING_ITEM : lists
  CONSIGNMENT ||--o| PROOF_OF_DELIVERY : proven_by
  UNLOADING_RECORD ||--o| PROOF_OF_DELIVERY : produces
  CONSIGNMENT ||--o{ DISCREPANCY_CASE : disputed
  DISCREPANCY_CASE ||--o{ CASE_EVENT : tracks
  EVIDENCE_FILE }o--|| TENANT : belongs

  PRODUCT_CATEGORY ||--o{ PRODUCT : groups
  WAREHOUSE ||--o{ STORAGE_LOCATION : contains
  PRODUCT ||--o{ STOCK_LEDGER : moves
  WAREHOUSE ||--o{ STOCK_LEDGER : at
  STOCK_LEDGER }o--o| TRIP : for
  PRODUCT ||--o{ STOCK_RESERVATION : reserved
  WAREHOUSE ||--o{ STOCK_AUDIT : counted
  STOCK_AUDIT ||--o{ STOCK_ADJUSTMENT : results

  CUSTOMER ||--o{ INVOICE : billed
  INVOICE ||--o{ INVOICE_LINE : has
  INVOICE_LINE }o--o| TRIP : for
  INVOICE ||--o{ CREDIT_DEBIT_NOTE : adjusted
  CUSTOMER ||--o{ PAYMENT : pays
  PAYMENT ||--o{ PAYMENT_ALLOCATION : splits
  INVOICE ||--o{ PAYMENT_ALLOCATION : settles
  VENDOR ||--o{ VENDOR_BILL : bills
  VENDOR_BILL ||--o{ VENDOR_PAYMENT : paid
  NUMBER_SERIES ||--o{ INVOICE : numbers
  TAX_RULE }o--|| TENANT : configured

  TENANT ||--o| TALLY_CONFIG : configures
  TALLY_CONFIG ||--o{ TALLY_MAPPING : maps
  TALLY_CONFIG ||--o{ TALLY_SYNC_JOB : runs
  TALLY_SYNC_JOB ||--o{ TALLY_SYNC_ITEM : contains

  TENANT ||--o{ LEAKAGE_FINDING : detects
  LEAKAGE_FINDING }o--o| TRIP : about
  TENANT ||--o{ SAVINGS_BASELINE : approves
  SAVINGS_BASELINE ||--o{ SAVINGS_MEASUREMENT : compared
  TENANT ||--o{ ROI_SCENARIO : models

  TENANT ||--o{ APPROVAL_REQUEST : routes
  APPROVAL_REQUEST ||--o{ APPROVAL_STEP : steps
  TENANT ||--o{ NOTIFICATION_RULE : sets
  NOTIFICATION_RULE ||--o{ NOTIFICATION : emits
  TENANT ||--o{ AUDIT_LOG : records
  TENANT ||--o{ OUTBOX_EVENT : queues
```

Integrity controls built into the schema:

- **RLS on every tenant table**; application role has no `BYPASSRLS`; a separate migration role owns DDL.
- **Idempotency**: `idempotency_key` unique per tenant on stock ledger, payments, fuel transactions,
  expenses, loading/unloading records and POD — an offline device that retries cannot double-post.
- **Stock**: balances are derived from `stock_ledger`; a per-(warehouse, product, batch) balance row is
  updated in the same transaction with `CHECK (qty_on_hand >= 0)` unless an approved override exists.
- **Invoices**: gapless numbering per tenant, series and financial year using a locked counter row;
  issued invoices are immutable; changes only through credit/debit notes.
- **Audit**: `audit_log` is append-only (no UPDATE/DELETE grants) and hash-chained per tenant
  (`hash = sha256(prev_hash || row)`), making tampering evident.
- **Evidence**: `evidence_file` stores S3 key, SHA-256, capture time, GPS and device; the bucket has
  versioning and Object Lock (governance mode) for POD and claim photographs.
- **Trip state machine**: transitions are validated server-side against an allowed-transition table;
  every change writes `trip_status_history` with actor, time, position and reason.

---

## 6. Repository structure

Monorepo, pnpm workspaces + Turborepo, TypeScript throughout.

```
viking/
├─ apps/
│  ├─ web/                  React + Vite + Tailwind + shadcn/ui + TanStack Query + MapLibre
│  ├─ mobile/               React Native (bare), background location, SQLite (op-sqlite + SQLCipher)
│  ├─ api/                  Lambda handlers (Hono), grouped: core/ (VPC) and edge/ (non-VPC)
│  └─ tally-agent/          Windows service (Node, packaged), outbound-only sync agent
├─ packages/
│  ├─ domain/               Pure business logic per module (no AWS, no HTTP) — unit tested
│  │  ├─ tenancy/ rbac/ fleet/ trips/ cargo/ inventory/ fuel/ maintenance/
│  │  ├─ workforce/ crm/ freight/ invoicing/ accounting/ leakage/ savings/ notifications/
│  ├─ db/                   Drizzle schema, migrations, RLS policies, seed data
│  ├─ contracts/            Zod schemas shared by API, web and mobile; OpenAPI generation
│  ├─ telemetry/            DynamoDB access, GPS validation, geofence maths
│  ├─ ui/                   Shared design tokens and components
│  ├─ i18n/                 en, hi, or message catalogues
│  └─ config/               eslint, tsconfig, test presets
├─ infra/                   AWS CDK (TypeScript): network, data, auth, api, realtime, web, observability, budgets
├─ tests/
│  ├─ e2e/                  Playwright (web), Maestro (mobile)
│  ├─ load/                 k6 scenarios (100 trucks, dashboards, reports)
│  └─ security/             cross-tenant and access-control suites
├─ docs/                    BRD, SRS, HLD, LLD, runbooks, manuals, traceability matrix
└─ .github/workflows/       ci, deploy-dev, deploy-staging, deploy-prod, security-scan
```

Infrastructure as Code: **AWS CDK** (same language as the application; one toolchain).
Environments: `dev` (scale-to-zero where possible, RDS stopped out of hours), `staging` (created for test
cycles and destroyed), `prod`.

---

## 7. Module-wise UI/UX design

Design language: dense, calm enterprise UI; one status colour system shared by web and mobile
(grey = planned, blue = in progress, amber = attention, red = exception, green = complete); light and
dark themes; tenant logo and accent colour; keyboard-first tables; every list has saved filters and export.

### Web (desktop first, responsive to tablet)

| Area | Screens | Key interactions |
|---|---|---|
| Control centre | Executive dashboard | KPI tiles with drill-down, period compare, exception queue ("needs your attention") |
| Live fleet | Full-screen map + vehicle list | Clustered markers that move in place, staleness badges, geofences, route playback scrubber, SOS banner |
| Trips | Kanban by lifecycle stage · calendar · table | Drag to assign truck/crew, timeline with audit trail, cost and margin panel |
| Bookings | Quotations, bookings, recurring templates | Freight auto-calculated from contract; convert quotation → booking → trip |
| Cargo | Loading, unloading, POD review, discrepancy cases | Side-by-side loaded vs. unloaded reconciliation, photo viewer with map pin, approve/reject |
| Inventory | Products, warehouses, ledger, transfers, audits | Scan-to-find, stock card per product, adjustment approvals |
| Fleet | Vehicles, documents, maintenance board, tyres | Expiry timeline, "blocked from assignment" flag, downtime log |
| Fuel | Entries, approvals, analytics, anomaly cases | Receipt image + map + odometer chain on one screen; variance by vehicle/driver |
| Workforce | Employees, attendance, leave, scorecards | Explainable score breakdown (each factor with its data) |
| Customers & vendors | Profiles, contracts, rate cards, outstanding | Credit-limit warnings at booking time |
| Finance | Invoices, notes, receipts, ageing, P&L views | Invoice builder from verified PODs, bulk consolidated invoicing |
| Revenue protection | Leakage findings | Identified → validated → recovered pipeline with amounts |
| Tally | Mapping, sync runs, errors, reconciliation | Retry, per-voucher status, agent heartbeat |
| Savings & ROI | Calculator, baseline, verified vs. estimated | Low/base/high scenarios; export to PDF |
| Approvals & alerts | Unified inbox, notification rules | Approve from list; escalation settings |
| Administration | Users, roles, permission matrix, branches, settings, audit log | Role editor with per-module permission grid |
| Platform (super admin) | Tenants, plans, usage, health, security events | Onboard, suspend, usage and cost per tenant |
| Customer portal | Requests, shipments, invoices, POD | Public tracking link (signed, expiring, read-only) |

### Mobile

| Role | Home | Flows |
|---|---|---|
| Driver | Today's trip card with one large primary action (Start · Arrived · Start loading · …) | Trip steps, navigation hand-off, fuel entry (photo → amount → odometer), expenses, POD (photos, signature), breakdown, SOS (press and hold). Input is locked while the vehicle is moving above a speed threshold, except SOS. |
| Helper | Assigned trip | Count verification, discrepancy report with photo |
| Manager | Exceptions and approvals | Loading/unloading with barcode scan, approvals, live map, reassign |

All mobile actions work offline: they are written to an encrypted SQLite outbox with an idempotency key
and synced when connectivity returns; photos upload in the background straight to S3.

Clickable wireframes are produced at the start of each phase for the modules in that phase.

---

## 8. Implementation roadmap and dependencies

| Phase | Scope | Depends on | Exit criteria |
|---|---|---|---|
| 0. Approval | This package, answers to Q1–Q8, AWS account ready | — | Architecture signed off |
| 1. Foundation | Monorepo, CDK baseline (network, RDS, Cognito, API, web hosting, budgets), schema + RLS, tenancy, RBAC, users, branches, vehicles + documents, customers, audit log, CI/CD | Phase 0 | Cross-tenant test suite green; a tenant can be onboarded and manage vehicles end to end |
| 2. Fleet operations | Mobile app shell, background GPS, ingestion, live map, trips and lifecycle, geofences, alerts and notification engine | 1 | 100-truck load test meets GPS targets |
| 3. Cargo & inventory | Products, warehouses, stock ledger, loading/unloading, photos, scanning, ePOD, discrepancy workflow | 2 | Reconciliation and offline sync tests green |
| 4. Financial controls | Fuel + anomalies, expenses and approvals, freight engine, invoicing, payments, leakage detection, Tally agent | 3, Q5, Q6, CA review | No duplicate financial postings under concurrency tests; Tally round-trip on the client's version |
| 5. Business intelligence | Executive dashboards, profitability, scorecards, savings measurement, ROI calculator, async reports | 4 | Figures reconcile to ledgers |
| 6. Production readiness | Security test, load test, restore drill, cost review, UAT, pilot 5–10 trucks, rollout to 50 | 5 | Acceptance criteria in §10 met; residual risks documented |

The requirements traceability matrix (requirement → module → API → entity → test) is created in Phase 1
and extended every phase.

---

## 9. AWS sizing and cost (50 trucks)

Region: `ap-south-1` (Mumbai); `us-east-1` only for CloudFront certificate and WAF. Figures are
planning estimates at roughly ₹85–90/USD, exclude GST, and **must be re-priced with the AWS Pricing
Calculator once the account exists** — they are not quotes.

| Component | Sizing | Spec estimate | Review comment |
|---|---|---:|---|
| Lambda | ARM64, 256–512 MB, ~4–5 M invocations | ₹900 | Reasonable; likely lower. |
| HTTP API | ~4–5 M requests (GPS batched 2–4 points/request reduces this) | ₹400 | Reasonable. |
| WebSocket API | ~20 manager connections, coalesced broadcasts | ₹1,800 | Depends entirely on fan-out discipline (G6); could be well under ₹1,000 or exceed ₹3,000 without coalescing. |
| RDS PostgreSQL | db.t4g.small, 50 GB gp3, Single-AZ, 7-day PITR | ₹3,430 | Reasonable. A 1-year reserved instance cuts roughly 30%. |
| DynamoDB | ~2.2 M telemetry writes + state updates + streams | ₹600 | Reasonable. |
| CloudFront, WAF, DNS | 1 web ACL, 3–4 managed rule groups, 1 hosted zone | ₹1,380 | WAF is mostly fixed cost; reasonable. |
| S3 | ~100 GB growing ~10 GB/month, lifecycle to IA/Glacier | ₹500 | Reasonable in year 1. |
| Location Service | Map tiles for dashboards, on-demand geocode/route | ₹1,800 | Most variable line; depends on dashboard hours. MapLibre with an alternative tile source is a fallback. |
| Cognito | ~215 MAU | ₹0 | True for password/TOTP; SMS OTP is extra (G10). |
| SQS, EventBridge, SES | Low volume | ₹350 | Reasonable. |
| CloudWatch, KMS | 14-day log retention, sampled debug logs, 2–3 CMKs | ₹700 | Needs log discipline to hold. |
| AWS Backup, misc. | Extra snapshots, data transfer | ₹600 | Reasonable. |
| **Total** | | **₹12,460** | Plausible; planning budget **₹15,000** stands. |

Not included (as the spec says): non-production environments (target under ₹2,500/month with RDS
stopped out of hours), domain, SMS/WhatsApp, payment gateway, e-invoice GSP, store fees, hardware, SIMs.

Cost guardrails delivered in Phase 1: AWS Budgets alerts at ₹10,000 / ₹12,500 / ₹15,000, Cost Anomaly
Detection, cost-allocation tags (`project=viking`, `env`, `module`), per-tenant usage metering
(GPS points, storage bytes, API calls, messages). Budget actions only notify — they never switch off
tracking or SOS.

Scaling path: 500 trucks ≈ db.t4g.medium + Multi-AZ, DynamoDB and Lambda scale linearly with usage;
1,000+ trucks ≈ consider RDS Proxy, read replica for reporting, and provisioned DynamoDB capacity.

---

## 10. Acceptance criteria

**Functional** — each requirement in the traceability matrix has at least one automated test; the 16
functional areas in spec §30 pass end to end on staging with real (not simulated) integrations enabled
for those the client has provided credentials for.

**Performance** (agreed test workload: 100 trucks at 30 s, 20 dashboard users, 1 year of seeded data)

| Metric | Target |
|---|---|
| GPS ingestion → dashboard | ≤ 5 s P95 |
| Standard API response | ≤ 1 s P95 |
| Acknowledged GPS points lost | 0 |
| Duplicate approved stock or financial postings | 0 (under concurrent retry test) |
| 24 h GPS history query for one vehicle | ≤ 2 s |
| Offline device (8 h of data) full sync | Completes without loss or duplicates |
| Large report | Generated asynchronously; user notified; no API timeout |
| Database restore drill | Successful PITR restore, documented time |

**Security** — automated cross-tenant suite (every endpoint called with another tenant's token and IDs
must return 403/404); RBAC matrix test per role; WebSocket subscription authorization test; signed-URL
expiry and scope test; OWASP ASVS L2 checklist; dependency and IaC scanning clean of high/critical
findings; MFA enforced for admin and accountant roles; no secrets in the repository.

**Failure scenarios** — all eleven scenarios in spec §30 executed with documented expected behaviour.

### Where the acceptance criteria stand (27 December 2026)

| Criterion | State |
|---|---|
| Automated tests | 510 tests pass, including the cross-company suite and the role matrix (`apps/api/test/security.test.ts`, `docs/security/rbac-matrix.md`). |
| GPS workload | Not run at the agreed 100 trucks every 30 seconds. A heavier run was: 50 trucks every 10 seconds for 3 minutes, 900 positions, none lost, 95 in 100 answered within 107 ms. |
| GPS to dashboard within 5 seconds | Not measured. |
| Standard API within 1 second | Not measured under load. During the load runs the business API's slowest answer was 125 ms. |
| 24-hour history for one truck within 2 seconds | Not measured. |
| Offline phone, 8 hours of data | Not measured. |
| Duplicate postings under concurrent retries | Covered by tests; not run as a load test. |
| Large report generated in the background | Reports answer directly; none has needed a background job at today's data size. |
| Restore drill | Done in December 2026 (`docs/runbooks/restore-drill.md`). |
| Dependency and infrastructure scanning | Clean: `npm audit` reports no known vulnerabilities and the infrastructure rules report no findings (27 December 2026). |
| Two-step sign-in for admin and accounts roles | Enforced. |
| Secrets in the repository | None found by the scan that runs before every commit. |
| OWASP ASVS level 2 checklist | Not gone through formally. |
| The eleven failure scenarios | Not executed as a set. |
| User acceptance and pilot with 5 to 10 trucks | Not started: needs the first real company. |

---

## 11. Risks and cost-escalation scenarios

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Phone-based background GPS unreliable on some Android OEMs / iOS | High | Tracking gaps | Foreground service, health heartbeat, stale indicators, hardware tracker option |
| WebSocket or Location Service usage higher than planned | Medium | +₹2–5k/month | Coalescing, viewport subscriptions, tile caching within terms, usage alarms |
| CloudWatch log volume | Medium | +₹1–3k/month | Structured logs at INFO, sampling, 14-day retention |
| Need for VPC interface endpoints or NAT creeps in | Medium | +₹700 to ₹3,500/month | Outbox pattern (G1); any exception documented and costed |
| Lambda → RDS connection exhaustion on bursts | Medium | API errors | Reserved concurrency on core-api, single connection per container, RDS Proxy as costed fallback (~₹2,000/month) |
| Single-AZ RDS outage | Low | Business APIs down (GPS continues) | Offline-first mobile, PITR, Multi-AZ switch |
| Tally version/connectivity differences | Medium | Phase 4 delay | Confirm version early (Q5); XML import/export fallback |
| Statutory rules change or are misapplied | Medium | Compliance exposure | Rules as configuration; CA sign-off before go-live |
| Employee location privacy complaints | Medium | Legal/HR | Tracking only on duty/trip, in-app disclosure and consent record, access logging of who viewed location |
| App Store rejection for background location | Medium | iOS delay | Clear purpose strings, on-trip-only tracking, review notes |
| Photo storage growth | Medium | S3 cost rises over years | On-device compression, lifecycle tiers, tenant storage quotas |
| Scope breadth | High | Schedule | Strict phase gates; no module starts before the previous one is accepted |

---

## 12. Approvals requested

1. AWS account approach (§0).
2. Technology decisions G1–G5 (outbox via DynamoDB Streams, lightweight handlers, Drizzle, RLS).
3. Answers to Q1–Q8.
4. Roadmap and phase gates (§8).
5. Acceptance criteria (§10).
