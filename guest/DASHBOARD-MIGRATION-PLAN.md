# AQX Favorites dashboard migration plan

Status: adapter and sessionless controller foundations implemented; the existing dashboard is not yet switched over.

## Preserve the existing interface

The current `guest/index.html` contains the established dashboard markup, styles, translations, and a protected inline application bundle. Do not redesign or replace the page. The migration should change only the data/authentication layer after the adapter contract is tested.

## Current legacy dashboard behavior discovered

The protected application bundle still contains these retired guest flows:
- `POST /guest/session` and `x-aqx-guest-token`
- `GET/POST /items`, `/items/import`, `PATCH/DELETE /items/:id`, and `POST /items/:id/restore`
- `GET/POST /collections`
- `POST /guest/device/trust`, `GET /guest/devices`, and device-token revocation
- old 8–32 character recovery-key generation, `/guest/recovery-key`, and `/guest/library-sync`
- legacy guest-token and session-only browser-storage keys

These routes must not be recreated against the new Guest Vault API. The new guest contract is vault UUID + 24-word BIP-39 phrase, with optional local remembered-device convenience. No guest session, bearer token, or server-issued guest device token is allowed.

## Dashboard state mapping

The dashboard currently uses this view model:
- item: `id, title, url, description, collection, tags, date, created, read, archived`
- collection: `id, name, icon, created`

The encrypted Guest Vault payload stores canonical item fields such as:
- item: `id, original_url, canonical_url, title, note, collection_id, tags, saved_at, updated_at, read, archived`
- collection: `id, name, icon, created`

The new `guest/aqx-dashboard-vault-adapter.js` translates between these two shapes without changing the UI. It supports load, add, partial update, archive, remove, batch import, and collection updates. Adapter tests verify that partial updates preserve notes/tags/collections and imported source metadata.\n\nThe new `guest/aqx-dashboard-vault-controller.js` provides a sessionless startup and operation boundary for the dashboard. It opens only an explicitly remembered local vault, requests recovery when no remembered vault is available, publishes dashboard snapshots after mutations, and never imports the legacy local cache automatically. It is currently isolated and tested; it is not yet loaded by `guest/index.html`.

## Next implementation steps

1. Integrate the tested sessionless controller into the protected dashboard application bundle, replacing its old startup path; if no remembered device exists, route to onboarding.
2. Replace the dashboard's cloud load/save calls with the dashboard adapter, preserving local read-state and UI preferences.
3. Map archive/restore to encrypted item updates; keep explicit delete separate.
4. Replace device-management UI actions with local IndexedDB trusted-device listing/revocation. Do not call legacy device endpoints.
5. Replace old recovery-key and library-merge UI with vault UUID + 24-word phrase recovery and an explicit export/import flow.
6. Keep the community/review features isolated from favorites storage. They need a separately verified service/API before changing their behavior.
7. Add browser-level regression tests for save, edit, archive, restore, import, collection membership, and no-session behavior.

## Data safety gates

- Do not automatically import legacy localStorage tokens or session flags.
- Do not overwrite or delete the user's local dashboard cache during the first connection.
- Preserve the local cache as a recovery source until a successful encrypted vault load and explicit migration confirmation.
- No live production write, deployment, or merge without explicit approval.
