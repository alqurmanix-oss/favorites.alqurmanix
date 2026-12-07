# AQX Guest Migration Bridge — v0.2 preview

Client-side helper for migrating a decrypted AQX Guest Vault payload into the signed-in user's personal AQX Favorites.

## Security model
- Restore/decrypt the Guest Vault in the browser first.
- Pass only the decrypted payload and the current AQX user's access token to this helper.
- Never pass a recovery phrase or vault access key to this module.
- Uses the authenticated `aqx-favorites-api` with `Authorization: Bearer <user access token>` and the Supabase publishable key.
- The Guest Vault is never deleted or modified by migration.

## Example
```js
const restored = await guestVault.restoreVault(vaultId, recoveryPhrase);
const result = await AQXGuestMigration.migrateGuestPayload({
  payload: restored.payload,
  accessToken: currentSession.access_token,
  publishableKey: SUPABASE_PUBLISHABLE_KEY,
  supabaseUrl: "https://YOUR_PROJECT.supabase.co"
});
```

Only show completion after checking the result counts. Ask the user to verify the account favorites before offering a separate, explicit guest-vault deletion action.

## Behavior
- Reads personal collections and existing personal favorites in pages.
- Reuses same-named personal collections; creates missing ones as private.
- Imports in batches of at most 100 items, grouped by destination collection.
- Removes URL fragments and trailing path slashes for duplicate comparison.
- Skips duplicates already in the account and duplicates inside the guest vault.
- Preserves source type, source name/platform/language, tags, metadata, original URL, title, description, and image URL when valid.
- Preserves the original guest collection ID in metadata as `aqx_guest_collection_id`.
- Skips invalid URLs and reports counts.
- Leaves the guest vault untouched.

## Test
Run:
```sh
node --check aqx-guest-migration.js
node test.js
```
The test uses a mocked API. It is not a live Supabase integration test.

## Production gate
1. Integrate into the Favorites UI after an authenticated AQX session is available.
2. Add a confirmation and post-migration review screen.
3. Run live HTTPS tests using a dedicated test account and test guest vault.
4. Test interruption/retry with more than 100 items.
5. Never delete the Guest Vault automatically.
