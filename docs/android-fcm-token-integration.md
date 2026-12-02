# Wasool Android FCM token integration

## Current repository state

This repository currently contains a web application served from Render. The checked-in Capacitor configuration declares:

- App ID: `com.ibrahimfamily.connect`
- Remote app URL: `https://ibrahim-family-chat.onrender.com`
- Web directory: `public`

The repository does **not** currently contain an `android/` native project or Gradle files, and `package.json` does not declare Capacitor packages. Therefore the Android FCM token provider must be added in the actual Android wrapper/build project (the AppCreator/native project), not by editing the web page alone.

## Existing web-to-server bridge

`public/index.html` exposes:

- `window.registerNativePushToken(token)`
- `window.onAppCreatorFcmToken(token)`
- `window.syncNativePushToken()`
- `window.onNativePushOpened(payload)`

The bridge stores the token locally and, after the member has authenticated, sends it to the authenticated endpoint:

`POST /api/push/native-token`

with JSON `{ "token": "...", "platform": "android" }` and the member's bearer token.

`public/app.js` already calls `syncNativePushToken()` during app startup after authentication, and offers a push activation button. The server persists tokens in `native_push_tokens` and sends FCM through Firebase Admin when `FIREBASE_SERVICE_ACCOUNT_JSON` is configured.

## Required native Android implementation

In the native Android wrapper project:

1. Confirm the final Android applicationId/package name. The checked-in config says `com.ibrahimfamily.connect`; do not register `com.wasool.mobile` unless the actual Android build is confirmed to use that ID.
2. Add the Firebase Android app for that exact applicationId in Firebase and include its matching `google-services.json` in the Android app module. Never commit service-account private keys.
3. Add Firebase Messaging to the Android app using the current Firebase Android setup instructions and the project's existing Gradle/plugin versions.
4. Implement a `FirebaseMessagingService` that:
   - receives `onNewToken(token)`;
   - sends the token into the WebView JavaScript bridge by invoking `window.onAppCreatorFcmToken(token)` on the UI thread after the page is ready;
   - retains the latest token and replays it after the WebView loads, so a token refresh that happens before page load is not lost;
   - forwards notification-open data to `window.onNativePushOpened(payload)`.
5. Request Android 13+ `POST_NOTIFICATIONS` runtime permission before displaying notifications. Create the notification channel used by the app (currently the server targets `ibrahim_calls`) and ensure native notification handling uses high priority for incoming-call events.
6. Ensure the bridge only accepts FCM tokens from the app's own native WebView. Do not expose the authenticated server token or Firebase service-account JSON to JavaScript.
7. Build and install a debug APK, sign in as a test member, and verify that `GET /api/push/native-status` reports at least one device for that member. Then send a test push and verify foreground, background, and locked-screen behavior.

## Safety and rollout

- Do not change the Render database or delete existing member/message data.
- Keep the work on this feature branch until Android token registration and test delivery pass.
- Do not merge or publish the change until the exact package ID, Firebase Android app, notification permission, token persistence, and delivery tests are verified.
- iOS requires a separate APNs/PushKit implementation; this Android setup does not enable iPhone push by itself.
