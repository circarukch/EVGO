# Putting the app in the stores

The app ID is `earth.evgo.app` on both stores. It can never change after the first upload.

The address of the server is built into the app, so host the server first and pass the address when building:
`--dart-define=API_BASE_URL=https://api.evgo.earth/v1`.

## Google Play

1. Make the upload key once, and keep a copy somewhere safe outside this repository:
   `keytool -genkey -v -keystore upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload`
2. Put `upload.jks` in `apps/mobile/android/` with a `key.properties` file (git ignores both):
   ```
   storeFile=upload.jks
   storePassword=...
   keyAlias=upload
   keyPassword=...
   ```
3. Raise `version` in `apps/mobile/pubspec.yaml`, then run `flutter build appbundle --release --dart-define=API_BASE_URL=...`.
4. Upload `build/app/outputs/bundle/release/app-release.aab` to the internal testing track first.

## App Store

1. On a Mac with Xcode, open `apps/mobile/ios/Runner.xcworkspace` and choose your team under Signing.
2. Run `flutter build ipa --release --dart-define=API_BASE_URL=...` and upload it with Transporter to TestFlight.

## Both stores ask for

- Privacy policy: `<website>/privacy`. Account deletion page: `<website>/delete-account`.
- A login for their reviewer. Set `REVIEW_LOGIN_PHONE` and `REVIEW_LOGIN_CODE` on the server, and remove them after review.
- What data is collected: mobile number, name and city on quote requests, charging and payment history. The camera picture never leaves the phone. There is no tracking and no advertising.
