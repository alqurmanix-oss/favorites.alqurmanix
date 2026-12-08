# Legacy dashboard integration inventory

Status: read-only inspection complete; no dashboard UI or runtime code changed.

## Protected bundle

`guest/index.html` keeps the existing markup, styles, translations, and protected inline application bundle. The inline bundle is encoded before delivery. It was decoded for static inspection only; it was not executed, rewritten, or replaced.

## Legacy cloud routes found

The old application still references these API operations:

- `POST /guest/session` to create a guest token.
- `GET/POST /items` for list/create.
- `GET /items?include_deleted=true...` for cloud synchronization.
- `POST /items/import` for import.
- `PATCH/DELETE /items/:id` and `POST /items/:id/restore` for item changes.
- `GET/POST /collections` for collection operations.
- `POST /guest/device/trust`, `GET /guest/devices`, and `DELETE /guest/devices/:id` for old server-managed device trust.
- `POST /guest/recovery-key` for the old short recovery-key flow.
- `POST /guest/library-sync` for the old library merge flow.

These routes are inventory only. They must not be reintroduced or called by the new sessionless Guest Vault integration.

## Legacy identity and migration storage keys

The old bundle declares these local storage keys:

- `aqx_favorites_guest_token_v1`
- `aqx_favorites_recovery_key_set_v1`
- `aqx_favorites_recovery_key_edit_v1`
- `aqx_favorites_sync_code_v1`
- `aqx_favorites_device_trusted_v1`
- `aqx_favorites_device_session_only_v1`
- `aqx_favorites_device_record_id_v1`
- `aqx_favorites_cloud_migrated_v1`
- `aqx_favorites_pending_v1`

The old bundle also uses session storage. Do not perform a blanket sessionStorage purge: first separate legacy authentication/session flags from unrelated transient interface state. Never migrate an old token into the new vault identity.

## Dashboard functions requiring backend replacement

The main cloud boundary is concentrated in:

- `api`, `bootCloud`, `syncCloud`, `flushPending`
- `recoverLibrary`, `loadGuestDevices`
- `addItem`, `act`, `importItems`, `handleImport`, `harvestImport`
- `renderSettings` and its settings action handlers

UI renderers and local interface behavior should remain intact. The new adapter already maps encrypted vault records to the existing dashboard item/collection view model.

## Safe integration sequence

1. Add an explicit startup gate that chooses remembered-vault access or the existing recovery/onboarding surface without creating a guest session.
2. Route dashboard load and mutation operations through the sessionless controller and adapter.
3. Map archive/restore to encrypted item updates; keep permanent deletion explicit.
4. Replace device settings actions with local IndexedDB trusted-device listing/revocation.
5. Replace the old short-key recovery and library-sync actions with vault UUID + 24-word recovery and explicit export/import.
6. Remove legacy identity/token writes only after the new startup and recovery paths are covered by browser tests.
7. Keep community/review and other non-favorites services isolated pending separate API verification.

## Data and release safeguards

- Do not automatically import or delete the old local cache or pending queue.
- Preserve local read state and UI preferences where their mapping is understood.
- Do not clear legacy storage until the user explicitly confirms a successful migration.
- Do not change HTML structure, CSS, visual design, or translations as part of this data-layer migration.
- Do not merge or deploy without explicit user approval.
