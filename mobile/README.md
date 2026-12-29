# Viking Fleet Management: Android and iOS apps

One app for fleet owners, office staff and drivers. It is a thin app around the Viking web
app: it opens `https://viking.xolnet.in/app`, which sends someone already signed in to their
own side of Viking and asks anyone else who is signing in. So every
change deployed to the site reaches the phones without a new store release. A new release is
only needed when something in this folder changes: the icon, the name, a permission.

| | |
|---|---|
| Store name | Viking Fleet Management |
| Name under the icon | Viking |
| App ID (Android package, iOS bundle) | `in.xolnet.viking` |
| Permissions | Location (while the app is in use), camera |
| Settings | `capacitor.config.json` |

## Android

Needs Android Studio (its Java and the Android SDK are used). From `mobile/`:

```
npm install
set JAVA_HOME=C:\Program Files\Android\Android Studio\jbr
set ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk
npm run android:release
```

This writes two files under `android/app/build/outputs/`:

- `bundle/release/app-release.aab`: the file Google Play asks for.
- `apk/release/app-release.apk`: installs straight onto a phone, for testing or for handing to
  a driver before the app is on Play.

Before each new upload to Play, raise `versionCode` by one (and `versionName` as you like) in
`android/app/build.gradle`. Play refuses a version code it has seen before.

### The signing key

`keys/viking-driver-upload.jks` and `android/keystore.properties` sign the release. They are
not in the repository and must never be. **Keep a copy of both somewhere safe**: Play only
accepts updates signed with the same upload key. If the key is lost, Google can reset it for an
app that uses Play App Signing (the default), but that takes a support request.

Without those two files the project still builds test versions (`npm run android:debug`).

### Publishing on Google Play

1. Create a Google Play Console developer account (one-time fee, identity check).
2. Create an app named "Viking Fleet Management", category Business, free.
3. Upload `app-release.aab` to an internal testing track first, then promote it to production.
4. The listing needs: the 512 px icon (`../apps/web/public/icons/viking-512.png`), a 1024 x 500
   feature graphic, at least two phone screenshots, a short and a full description, and the
   privacy policy address, https://viking.xolnet.in/privacy.
5. Data safety form: the app collects precise location and photos, tied to the driver's
   account, for the transport company's own operations; data is encrypted in transit.
6. A new personal developer account must run a closed test with at least 12 testers for 14 days
   before production. An organisation account does not have that rule.

## iOS

The project is in `ios/`. It can only be built on a Mac with Xcode, or on a cloud Mac build
service. On the Mac, from `mobile/`:

```
npm install
npx cap sync ios
npx cap open ios
```

In Xcode: choose the Apple developer team under Signing & Capabilities, then Product > Archive,
then Distribute App to App Store Connect.

`npx cap sync ios` must be run once on the Mac: it links the app library into the project, a
step Windows does not allow.

### iOS without a Mac

`.github/workflows/ios.yml` builds the app on one of GitHub's Mac machines. It runs only when
started by hand: on GitHub, open Actions, choose "iOS app", press Run workflow.

- Mode **check** compiles the app without signing it. It needs no Apple account and shows that
  the project builds.
- Mode **upload** signs the app and sends it to App Store Connect, where it appears under
  TestFlight. It needs four repository secrets (Settings > Secrets and variables > Actions):

  | Secret | Where it comes from |
  |---|---|
  | `APPLE_TEAM_ID` | developer.apple.com > Membership details |
  | `ASC_KEY_ID`, `ASC_ISSUER_ID` | App Store Connect > Users and Access > Integrations > App Store Connect API. Create a key with the Admin role. |
  | `ASC_KEY_P8_BASE64` | The `.p8` file downloaded with that key, base64-encoded. In PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("AuthKey_XXXX.p8"))` |

  Give each upload a build number higher than the last. The app must already exist in App
  Store Connect with bundle ID `in.xolnet.viking`.

Mac minutes on a private repository count ten times against the GitHub plan's free minutes; a
run takes roughly 5 to 10 minutes. The upload mode has not been run yet, because it needs the
Apple account.

The app is for iPhone only, so the App Store does not ask for iPad screenshots.

### Publishing on the App Store

The text, screenshots and form answers for both stores are in `store/listing.md`.

1. Enrol in the Apple Developer Program (yearly fee).
2. In App Store Connect, create an app with bundle ID `in.xolnet.viking`.
3. Upload the archive from Xcode, add screenshots (6.7 inch and 6.5 inch iPhone), a description
   and the privacy policy address (https://viking.xolnet.in/privacy), and fill in App Privacy (location and photos, linked to
   the user, used for app functionality).
4. App Review needs a working sign-in: give them the company code, Employee ID and PIN of a
   demo driver in the review notes.
5. Apple sometimes rejects apps that only show a website (guideline 4.2). The camera, location
   and offline use count in this app's favour; say so in the review notes.

## Icons and launch screens

Drawn by `../scripts/make-app-icons.py` (run with `python`), which also writes
`store/icon-1024.png` for the store listings.
