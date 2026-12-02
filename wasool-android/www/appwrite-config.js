/* Wasool Appwrite client bootstrap.
 * Public client configuration only: never place API keys or service-role secrets here.
 * Existing login, PostgreSQL data, Socket.IO and LiveKit remain on Render until migration is tested.
 */
(() => {
  "use strict";

  const sdk = window.Appwrite;
  if (!sdk || !sdk.Client || !sdk.Account || !sdk.TablesDB || !sdk.Storage) {
    console.error("Wasool Appwrite SDK failed to load.");
    return;
  }

  const client = new sdk.Client()
    .setEndpoint("https://fra.cloud.appwrite.io/v1")
    .setProject("6b0f986b002f5984a315");

  window.wasoolAppwrite = Object.freeze({
    client,
    account: new sdk.Account(client),
    tablesDB: new sdk.TablesDB(client),
    storage: new sdk.Storage(client),
    configured: true
  });

  console.info("Wasool Appwrite client initialized. Legacy Render backend remains active.");
})();
