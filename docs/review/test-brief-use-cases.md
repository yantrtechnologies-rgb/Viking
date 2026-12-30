# Viking: use cases and test brief for an outside reviewer

Written 2026-12-30 for an independent review. It holds no logins, keys or account numbers.

## What Viking is

Viking is a web and phone app that Indian transport companies use to run their trucks. Many
companies share one system (multi-tenant); each must see only its own data.

- Site: https://viking.xolnet.in (public landing page, sign-in, privacy policy at /privacy)
- Phone app: "Viking Fleet Management" for Android and iPhone. It is a thin shell that opens the
  site's /app page, which asks "Who is signing in?" (driver, or office and fleet owner).
- Hosting: AWS Mumbai, serverless. Lambda API behind API Gateway, Postgres with row-level
  security, DynamoDB for GPS history, S3 for photos and documents, CloudFront for the site,
  Cognito for office sign-in, a WebSocket for the live map.

## Who uses it

| Person | Signs in with | Sees |
|---|---|---|
| Company owner / admin | Email, password, authenticator code | Everything in their company |
| Manager | Email and password | Trips, vehicles, drivers, map; no money approvals |
| Accountant | Email, password, authenticator code | Invoices, payments, settlements, exports |
| Fleet owner (leases trucks to the company) | Email and password | Only their own trucks, trips and settlements |
| Driver | Employee ID and PIN, tied to one phone | Only their own trips |
| Customer | A portal login or an unguessable tracking link | Only their own consignments |
| Platform admin (Xolnet) | Email, password, authenticator code | Companies, plans, discounts, health |

## Use cases to test

### Trips and operations
1. Book a trip with several loading points and several unloading points; assign truck and driver.
2. Driver starts the trip, reaches each stop, uploads delivery proof photos, reports a breakdown.
3. Driver works for hours with no signal; everything syncs once, without duplicates, when back.
4. Quotation becomes a booking; a saved booking template is reused.
5. Detention charges are worked out when a truck waits too long at a stop.
6. A cargo shortage or leakage is recorded and charged.

### Tracking
7. Register a GPS tracker (HTTPS push from the device or the vendor's platform) and see the truck
   on the live map within seconds.
8. Use the driver's phone as the tracker when a truck has none.
9. Draw a planned route by picking it on a map; get an alert when the truck leaves it.
10. Alerts for overspeed, long idling, night driving, tracker offline, fuel drop.
11. Share a tracking link with a customer; it must expire and show one consignment only.

### Money
12. Rate cards price a trip per tonne, per km or per trip.
13. Issue a GST invoice; it cannot be edited afterwards, only cancelled by a credit note.
14. Record a payment; the same payment sent twice (retry, double click) must post once.
15. TDS is deducted and reported; settlements pay fleet owners for leased trucks.
16. Export vouchers to Tally.
17. Driver expenses and fuel entries need approval; suspicious fuel fills are flagged.

### Fleet upkeep
18. Maintenance schedules, tyre fitting and rotation, spare-part stock, document expiry reminders.
19. Driver attendance and savings.

### Company and platform
20. Owner invites staff, gives roles, limits a user to one branch.
21. Subscription plans switch features on and off; discounts and a price calculator for the
    platform admin; a suspended company loses access at once.
22. Messages go out by email and WhatsApp.
23. An in-app AI assistant answers questions about using Viking only, from the help guide; it
    must refuse anything else and never reveal another company's data.

## Security design as built (please attack these claims)

- Tenant isolation twice: every API query is scoped to the caller's company, and Postgres
  row-level security is forced on every tenant table. The app's database role cannot bypass it.
- Deny by default; one permission checked per route before input is read.
- Office sign-in through Cognito (10+ character passwords, lockout). Two-step sign-in is forced
  for roles that can move money or manage users.
- Driver sign-in: Employee ID + PIN, bound to the first phone that signs in.
- Input validated with schemas; SQL is parameterised; strict content security policy.
- Uploads go straight to S3 with signed links (15 minutes to upload, 5 to view), type and size
  signed.
- GPS device tokens are stored hashed. Integration secrets are encrypted.
- Money and stock entries carry idempotency keys; posted documents are locked by triggers.
- Audit log of every business change. API throttling. CORS limited to the site.
- Known accepted gaps: single-zone database, manual database password rotation, Cognito
  advanced threat protection off, no penetration test by a human yet.

## What we want from the reviewer

1. Test cases for each use case above: normal path, edge cases, and misuse.
2. The vulnerabilities most likely in a system built this way, in order of risk, with how to
   check each one. Look hard at: one company reading another's data, a fleet owner or driver
   seeing more than their own, driver PIN guessing and phone binding, tracking links, signed
   links, the WebSocket, GPS ingest with forged data, the AI assistant (prompt injection, data
   leaks), offline sync, and the phone app shell.
3. Anything visible from the public site alone (headers, exposed files, sign-in behaviour) —
   look only, do not attack or load-test it.
4. Recommendations to improve the product, the security and the store listing, in order of value.
