# Appwrite migration preparation — Wasool

## Project connection
- Endpoint: https://fra.cloud.appwrite.io/v1
- Project ID: 6b0f986b002f5984a315
- Android application ID: com.wasool.mobile

The public Appwrite Web SDK is loaded by `www/index.html` and initialized in `www/appwrite-config.js` as `window.wasoolAppwrite`.

## Important scope
This is an isolated preparation branch. It does **not** switch authentication, user records, messages, friendships, media, calls, or notifications to Appwrite.

The production backend remains Render + PostgreSQL + JWT + Socket.IO + LiveKit. Do not remove Firebase/FCM or change Render production environment variables during this preparation.

## Console setup still required
1. In Appwrite Console, register the hosted web origin used by the app (currently `ibrahim-family-chat.onrender.com`) under the appropriate Web platform.
2. Register Android with package ID `com.wasool.mobile`.
3. Confirm the iOS bundle identifier before registering the Apple platform.
4. Create a non-production database and tables only after agreeing on the schema and permissions.

## Migration sequence
1. Take and verify a PostgreSQL backup before any data movement.
2. Inventory the existing schema, account login model, foreign keys, media references, and pending calls.
3. Design Appwrite tables and permissions without changing the production app.
4. Plan account migration carefully: the existing app uses Render-issued JWTs and password hashes. Do not assume these sessions or hashes can be copied directly into Appwrite Auth.
5. Migrate a test copy of data and validate counts, relationships, privacy rules, and media access.
6. Build and test a staging client; retain Render as the rollback path.
7. Switch production only after explicit approval and successful acceptance tests.

## Push notifications
Appwrite Push is a separate implementation task. The current Android wrapper is Capacitor, not a native Appwrite Android/Apple SDK application. Do not assume the Web SDK bootstrap alone enables native background call notifications. Verify the supported native bridge and iOS APNs requirements before replacing the existing push path.

## Secrets
Never put Appwrite API keys or service-role credentials in browser code, Git, APKs, or chat. If a server-side Appwrite API key is later required, store it only as a protected Render environment variable and grant the minimum required scopes.
