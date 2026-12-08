# AQX Favorites dashboard migration plan

Status: dashboard adapter, sessionless controller, and runtime boundary implemented and covered by automated tests. A Chromium harness now loads the unchanged dashboard DOM with the runtime and exercises a DOM control through a test seam. The existing dashboard application is not yet switched over. The DOM binding module is isolated and now has regression tests for read, archive/restore, soft-delete, and explicit permanent-delete semantics; it is intentionally not loaded by `guest/index.html` while the protected legacy bundle still creates guest sessions. The embed widget data layer has been migrated separately.

## Preserve the existing interface

The current `guest/index.html` contains the established dashboard markup, styles, translations, and a protected inline application bundle. Do not redesign or replace the page. The migration changes only the data/authentication layer after the adapter contract is tested.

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

`guest/aqx-dashboard-vault-adapter.js` translates between these shapes and supports load, add, partial update, archive, remove, batch import, and collection updates.

`guest/aqx-dashboard-vault-controller.js` provides sessionless startup and operation control. It opens only an explicitly remembered local vault, requests recovery when no remembered vault is available, publishes snapshots after mutations, and never imports the legacy local cache.

`guest/aqx-dashboard-runtime.js` is the next integration boundary for the protected dashboard. It exposes the same view-model operations, keeps local read-state when refreshing, redirects to onboarding when no remembered vault is linked, and does not read legacy guest tokens or pending queues. It is tested in isolation and is not yet loaded by `guest/index.html`.

## Next implementation steps

1. Complete and pass the new runtime unit/static tests.
2. Add a browser integration harness that loads the unchanged dashboard DOM with the runtime and verifies a dashboard control can call the runtime through a DOM event. The harness strips the protected legacy script before loading the page, so it cannot create a legacy guest session. (Implemented; CI validation is being rerun after aligning soft-delete behavior.)
3. Build and test isolated DOM bindings for the existing add form and favorite actions (read, archive/restore, soft-delete, explicit permanent delete). The bindings are implemented in `guest/aqx-dashboard-dom-bindings.js` and tested in `guest/aqx-dashboard-dom-bindings.test.mjs`; they are not loaded in production yet. Next, replace the protected bundle's startup and favorites data operations with the runtime. Preserve the existing markup, styles, translations, and visual design.
4. Map archive/restore to encrypted item updates; keep permanent delete explicit.
5. Replace device-management UI actions with local IndexedDB trusted-device listing/revocation. Do not call legacy device endpoints.
6. Replace old recovery-key and library-merge UI with vault UUID + 24-word phrase recovery and explicit export/import.
7. Keep community/review features isolated from favorites storage. They need a separately verified service/API before changing their behavior.
8. Add browser-level regression tests for save, edit, archive, restore, import, collection membership, and no-session behavior.

## Data safety gates

- Do not automatically import legacy localStorage tokens, pending queues, or session flags.
- Do not overwrite or delete the user's local dashboard cache during the first connection.
- Preserve the local cache as a recovery source until a successful encrypted vault load and explicit migration confirmation.
- Guest Vault records must not auto-expire or auto-delete. Permanent deletion remains an explicit owner action.
- No live production write, deployment, or merge without explicit approval.
