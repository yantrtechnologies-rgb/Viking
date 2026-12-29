# Viking Driver: what to type into Google Play and the App Store

Everything the two stores ask for, ready to copy. Files named here are in this folder.

| | |
|---|---|
| App name | Viking Driver |
| App ID | `in.xolnet.viking.driver` |
| Version | 1.0 (build 1) |
| Publisher | Xolnet Technologies Private Limited |
| Category | Business |
| Price | Free, no adverts, no in-app purchases |
| Privacy policy | https://viking.xolnet.in/privacy |
| Website | https://viking.xolnet.in |
| Support email | viking@xolnet.in |

## Files to upload

| What | File |
|---|---|
| Android app bundle (Play) | `../dist/viking-driver-1.0.aab` |
| Android test install (not for Play) | `../dist/viking-driver-1.0.apk` |
| Icon, 1024 px (App Store; Play scales it to 512) | `icon-1024.png` |
| Play feature graphic, 1024 x 500 | `feature-graphic-1024x500.png` |
| Play phone screenshots, 1080 x 1920 | `screenshots/android/` |
| iPhone 6.7 inch screenshots, 1290 x 2796 | `screenshots/iphone-6.7/` |
| iPhone 6.5 inch screenshots, 1242 x 2688 | `screenshots/iphone-6.5/` |

The screenshots show the demo company, Mahanadi Roadlines (Demo). No real driver or customer
appears in them.

## Text for both stores

**Short description** (Play, 80 characters at most):

> Trips, delivery proof and road expenses for drivers of companies using Viking.

**Subtitle** (App Store, 30 characters at most):

> Trips and delivery proof

**Full description:**

> Viking Driver is the driver's side of Viking, the transport management system your company
> uses to run its trucks.
>
> Sign in with the company code, Employee ID and PIN your office gave you. You stay signed in
> on your phone.
>
> What you can do:
>
> - See the trips given to you, with the pickup and delivery points and directions to each.
> - Tell the office each step with one tap: reached the loading point, loaded, on the way,
>   reached the delivery point, delivered.
> - Record loading and delivery with photos and the quantity, so the proof of delivery reaches
>   the office the same minute.
> - Enter fuel filled and money spent on the road, with a photo of the bill.
> - Mark your attendance and ask for leave.
> - Report a breakdown, or press and hold SOS in an emergency.
>
> Your location is shared with your office only while one of your trips is under way and the
> app is open. It stops when the trip ends.
>
> The app keeps working where the network is poor. What you enter is kept on the phone and
> sent when the signal returns.
>
> This app is for drivers of transport companies that use Viking. If your company does not use
> Viking yet, ask your office to visit viking.xolnet.in.

**Keywords** (App Store, 100 characters at most):

> transport,truck,driver,trip,delivery,POD,fleet,logistics,lorry,fuel,attendance

**Promotional text** (App Store, optional):

> Trips, delivery proof, fuel and expenses, straight from the driver's phone to the office.

## Google Play: the forms

**App access.** All of the app is behind a sign-in. Choose "All or some functionality is
restricted" and give the reviewer a demo driver: company code, Employee ID and PIN. Set a
fresh PIN for that driver in Viking just before you submit, and type it only into the Play
form. Do not write it in this file.

**Adverts.** No.

**Content rating.** Category: Utility, productivity, communication or other. Answer No to
every question on violence, sex, language, drugs and gambling. The app does share the user's
location with other users (the driver's office): answer Yes to that question.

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
| Location, precise | Where the truck is during a trip, and where each step happened |
| Photos | Loading and delivery photos, fuel bills, receipts |
| Personal info: name | The driver's name, as entered by the office |
| Personal info: user IDs | Company code and Employee ID |
| Financial info: other | Fuel and road expenses the driver enters |
| App activity: other user-generated content | Trip steps, breakdown reports, leave requests |

**Permissions.** Location is used only while the app is open. The app does not ask for
background location, so Play's background location form does not apply.

**Account deletion.** Accounts are created by the transport company's office, not inside the
app, so Play's in-app account deletion rule does not apply. Say this if asked.

**Release order.** Upload the bundle to Internal testing first. Install it from Play on one
phone and sign in. Then promote it to Production. A new personal developer account must first
run a closed test with 12 testers for 14 days; an organisation account does not.

## App Store: the forms

**Age rating.** 4+. Answer None to every content question.

**App Privacy.** Data linked to the user, used for App Functionality only, not used for
tracking:

- Location: precise location
- User content: photos
- Contact info: name
- Identifiers: user ID
- Financial info: other financial info
- User content: other user content

**Encryption.** The app only uses the phone's own HTTPS. The project already declares this,
so App Store Connect will not ask on each upload.

**Sign-in for App Review.** Give the same demo driver as for Play, in the "Sign-in required"
box: company code as the note, Employee ID as the user name, PIN as the password.

**Review notes** (copy this):

> Viking Driver is used by truck drivers employed by transport companies that subscribe to
> Viking (viking.xolnet.in). Accounts are created by the driver's employer, so there is no
> sign-up or account deletion inside the app.
>
> To sign in, use the company code, Employee ID and PIN given above.
>
> The app uses the camera for loading and delivery photos and for bills, and the phone's
> location to record where each trip step happened and to show the office where the truck is
> during a trip. Location is used only while the app is open and a trip is under way. Entries
> made without a network are kept on the phone and sent later.

## What only you can do

1. Open the two developer accounts: Google Play Console (one-time fee) and the Apple Developer
   Program (yearly fee). Both ask for identity documents and a payment card. For a company
   account both ask for a D-U-N-S number for Xolnet Technologies Private Limited.
2. Create the app in each console with the App ID above.
3. For iPhone, make an App Store Connect API key and add it to the GitHub repository's
   secrets. The steps are in `../README.md` under "iOS without a Mac".
