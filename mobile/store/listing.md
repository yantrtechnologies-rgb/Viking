# Viking Fleet Management: what to type into Google Play and the App Store

Everything the two stores ask for, ready to copy. Files named here are in this folder.

| | |
|---|---|
| Store name | Viking Fleet Management |
| Name under the icon | Viking |
| App ID | `in.xolnet.viking` |
| Version | 1.0 (build 1) |
| Publisher | Xolnet Technologies Private Limited |
| Category | Business |
| Price | Free to download. Nothing is sold inside the app, and there are no adverts. |
| Privacy policy | https://viking.xolnet.in/privacy |
| Website | https://viking.xolnet.in |
| Support email | viking@xolnet.in |

One app serves everyone: fleet owners, office staff and drivers. It opens on a screen that
asks who is signing in.

## Free, although Viking is a paid service

Companies pay Xolnet for Viking per truck, by invoice, outside the app. The app only lets
people who already have an account sign in. So in both stores:

- Price: **Free**.
- In-app purchases: **None**.

Both stores allow this for a service sold to businesses. To stay within their rules, the app
must never show a "buy", "upgrade" or "pay" button, a price list, or a link to pay online for
the subscription. That is why the app shows its sign-in screens without the public website's
pricing section. If online payment for subscriptions is added later, keep it on the website.

## Files to upload

| What | File |
|---|---|
| Android app bundle (Play) | `../dist/viking-1.0.aab` |
| Android test install (not for Play) | `../dist/viking-1.0.apk` |
| Icon, 1024 px (App Store; Play scales it to 512) | `icon-1024.png` |
| Play feature graphic, 1024 x 500 | `feature-graphic-1024x500.png` |
| Play phone screenshots, 1080 x 1920 | `screenshots/android/` |
| iPhone 6.7 inch screenshots, 1290 x 2796 | `screenshots/iphone-6.7/` |
| iPhone 6.5 inch screenshots, 1242 x 2688 | `screenshots/iphone-6.5/` |

Upload the screenshots in this order (Play takes up to 8, the App Store up to 10):

1. `5-live-map.png`: every truck on the map
2. `6-overview.png`: the owner's overview
3. `7-trips.png`: the trip list
4. `2-home.png`: the driver's home
5. `3-trip.png`: a driver's trip
6. `4-trip-actions.png`: delivery proof, breakdown and SOS
7. `0-start.png`: who is signing in

The screenshots show the demo company, Mahanadi Roadlines (Demo). No real driver or customer
appears in them.

## Text for both stores

**Short description** (Play, 80 characters at most):

> Live trucks, trips and delivery proof for transport companies that use Viking.

**Subtitle** (App Store, 30 characters at most):

> Trucks, trips, delivery proof

**Full description:**

> Viking Fleet Management is the phone app for Viking, the transport management system your
> company uses to run its trucks. One app serves fleet owners, office staff and drivers.
>
> FOR FLEET OWNERS AND OFFICE STAFF
>
> Sign in with your Viking email and password.
>
> - See every truck on a live map: moving, idling, parked or offline.
> - Follow each trip from booking to delivery, with the photos and quantities recorded at
>   loading and delivery.
> - Get alerts for route deviation, long stops, overspeeding and breakdowns.
> - Check fuel, expenses, invoices and dues from wherever you are.
> - Fleet owners who lease trucks to a transport company see their own vehicles, trips and
>   settlements.
>
> FOR DRIVERS
>
> Sign in with the company code, Employee ID and PIN your office gave you.
>
> - See the trips given to you, with directions to the pickup and delivery points.
> - Tell the office each step with one tap: reached, loaded, on the way, delivered.
> - Record loading and delivery with photos, so the proof of delivery reaches the office the
>   same minute.
> - Enter fuel filled and money spent on the road, with a photo of the bill.
> - Mark attendance, ask for leave, report a breakdown, or press and hold SOS in an emergency.
>
> A driver's location is shared with the office only while one of their trips is under way and
> the app is open. The driver's side keeps working where the network is poor: entries are kept
> on the phone and sent when the signal returns.
>
> An account is needed. Accounts are given by your transport company. If your company does not
> use Viking yet, visit viking.xolnet.in.

**Keywords** (App Store, 100 characters at most):

> fleet,truck,transport,GPS,tracking,trip,driver,delivery,POD,logistics,lorry,fuel

**Promotional text** (App Store, optional):

> Every truck on a live map, every trip from booking to delivery proof, on your phone.

## Google Play: the forms

**App access.** All of the app is behind a sign-in. Choose "All or some functionality is
restricted" and give the reviewer two demo logins from the demo company: an office login
(email and password) and a driver (company code, Employee ID and PIN). Set a fresh password
and PIN just before you submit, and type them only into the Play form. Do not write them in
this file.

**Adverts.** No.

**Content rating.** Category: Utility, productivity, communication or other. Answer No to
every question on violence, sex, language, drugs and gambling. The app does share a user's
location with other users (a driver's location with their office): answer Yes to that.

**Target audience.** 18 and over. The app is not for children.

**News app, health app, government app, financial features.** No to each.

**Data safety.**

| Question | Answer |
|---|---|
| Does the app collect or share user data? | Yes, collects. Does not share with third parties. |
| Is all data encrypted in transit? | Yes |
| Can users ask for their data to be deleted? | Yes: through their transport company, or by writing to the grievance officer named in the privacy policy |

Data types collected, each "collected", "not shared", required, and for the purpose
"App functionality":

| Data type | What it is here |
|---|---|
| Location, precise | A driver's phone during a trip, and where each trip step happened |
| Photos | Loading and delivery photos, fuel bills, receipts |
| Personal info: name | The person's name, as entered by their company |
| Personal info: email address | Office staff and fleet owners sign in with it |
| Personal info: user IDs | Company code and Employee ID of a driver |
| Financial info: other | Fuel and road expenses, invoices and dues of the company |
| App activity: other user-generated content | Trip steps, breakdown reports, leave requests |

**Permissions.** Location is used only while the app is open. The app does not ask for
background location, so Play's background location form does not apply.

**Account deletion.** Accounts are created by the transport company, not inside the app, so
Play's in-app account deletion rule does not apply. Say this if asked.

**Release order.** Upload the bundle to Internal testing first. Install it from Play on one
phone and sign in both ways. Then promote it to Production.

## App Store: the forms

**Price.** Free. **In-app purchases.** None.

**Age rating.** 4+. Answer None to every content question.

**App Privacy.** Data linked to the user, used for App Functionality only, not used for
tracking:

- Location: precise location
- User content: photos
- Contact info: name, email address
- Identifiers: user ID
- Financial info: other financial info
- User content: other user content

**Encryption.** The app only uses the phone's own HTTPS. The project already declares this,
so App Store Connect will not ask on each upload.

**Sign-in for App Review.** Put the office demo login in the "Sign-in required" box, and the
driver's company code, Employee ID and PIN in the review notes box.

**Review notes** (copy this, then add the driver login below it):

> Viking is a transport management service sold directly to transport companies, which pay
> for it by invoice outside the app (guideline 3.1.3(c), enterprise services). The app sells
> nothing and has no sign-up: accounts are created by the customer company for its own staff,
> drivers and fleet owners, so there is no account creation or deletion inside the app.
>
> The first screen asks who is signing in. "Office or fleet owner" uses the email and password
> given above. "Driver" uses the company code, Employee ID and PIN given below.
>
> The driver's side uses the camera for loading and delivery photos and for bills, and the
> phone's location to record where each trip step happened and to show the office where the
> truck is during a trip. Location is used only while the app is open and a trip is under way.
> Entries made without a network are kept on the phone and sent later.

## What only you can do

1. Tick the legal declarations when each store asks, and press the final "send for review"
   yourself or tell Claude to.
2. For iPhone, make an App Store Connect API key and add it to the GitHub repository's
   secrets. The steps are in `../README.md` under "iOS without a Mac".
3. Set the demo password and PIN for the reviewers just before submitting.
