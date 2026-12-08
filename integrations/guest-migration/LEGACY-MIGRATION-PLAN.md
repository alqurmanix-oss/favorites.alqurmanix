# Legacy Guest Favorites → Encrypted Guest Vault migration plan

Status: implementation in progress on a draft feature branch; production data has not been changed or deleted.

## Non-negotiable guest model

- A guest has no login, guest session, session token, or server-issued device token.
- A guest vault is accessed with its vault UUID and 24-word recovery phrase.
- Remember-this-device is an optional local encrypted-key convenience only. It is not a session or authentication identity.
- Do not recreate `/guest/session`, `SESSION_ONLY_KEY`, `x-aqx-guest-token`, or old `device_token` behavior in the new guest flow.

## Known legacy state

The original legacy onboarding, save, recent, and extension flows referred to the retired `aqx-favorites-guest` endpoint, old `/items` routes, and `x-aqx-guest-token`. The onboarding/save/recent pages have now been migrated on the feature branch to the new Guest Vault SDK. The extension is local-only and no longer uses its old token/device values; those legacy values are left untouched in existing browser storage and are not read or transmitted. The main `guest/index.html` dashboard is still awaiting integration.

These legacy values are not compatible with the encrypted Guest Vault API:
- A legacy token is not a new vault UUID.
- A legacy token or old 8–32 character recovery key is not a 24-word BIP-39 phrase.
- A new Guest Vault requires a vault UUID plus its 24-word phrase for cross-device recovery.

No assumption is made that legacy server-side records are currently retrievable. Their existence, schema, token-hash format, and recoverability must be established before offering migration.

## Safe migration routes (in order)

### Route A — supported legacy export
If a verified, authorized legacy read/export route exists, retrieve the legacy items without changing the source. Validate the response and preserve the raw export as a user-controlled downloadable backup before conversion.

### Route B — controlled server-side bridge
If records remain in the database but the old public endpoint is retired, build a narrowly scoped migration bridge only after inspecting the actual schema and token verification logic. The bridge must:
- accept the legacy credential over HTTPS only, without creating a guest session;
- validate it using the existing server-side verifier/hash mechanism (never compare or store plaintext credentials in logs);
- read only the one legacy library authorized by that credential;
- return a bounded, paginated export or stream to the requesting browser;
- be rate-limited and audited without recording credentials or favorite contents;
- have no delete, overwrite, or arbitrary-owner lookup capability;
- be tested against a disposable copy before any production access;
- be disabled after the migration window.

The browser then creates a new encrypted Guest Vault locally through the existing SDK, imports the validated items into its encrypted payload, and displays the new vault UUID + recovery phrase. The legacy library remains untouched.

### Route C — user-provided export
If neither supported export nor a safe bridge is available, provide an import path for a file the user already exported from a supported browser/service. Do not claim the old AQX cloud library can be recovered through this route.

## Conversion rules

- Preserve original URL, canonical URL, title, saved date, notes, tags, collection/group, and available source metadata.
- Normalize URLs only for duplicate detection; do not discard the original URL.
- Detect duplicates inside the source and report them.
- Reject unsafe schemes and malformed records without aborting the whole import.
- Import in bounded batches with progress and retry support.
- Keep a pre-migration export until the user confirms the new library is correct.
- Never delete the old source automatically. Any later deletion must be a separate explicit owner action.

## New Guest Vault target

The imported payload must use the current schema accepted by `createGuestFavorites`:
`{ format: "aqx-guest-favorites", schema_version: 1, items: [], collections: [], metadata: {} }`.

The existing Guest Vault SDK and crypto format must be used as-is. Do not change the KDF, encryption version, or phrase derivation as part of this migration.

## UX constraints

- Preserve the current page layout, CSS, colors, spacing, typography, and button placement.
- Replace legacy data-flow JavaScript only with the new Guest Vault SDK and trusted-device helper.
- Store only the non-secret vault UUID in localStorage. The remembered access key is encrypted in IndexedDB using a non-extractable CryptoKey; never persist the phrase or plaintext access key.
- Never put a recovery phrase or legacy token in a URL, query, fragment, analytics, logs, or referrer. QR export must be an offline text payload, not a URL.
- The guest flow must work without any session lifecycle or account sign-in.
- If old data cannot be recovered safely, explain that honestly and offer supported file import; never silently start a new empty library over an existing one.

## Release gates

1. Read-only inspect the legacy Edge Function source/configuration and database schema; do not expose service-role credentials.
2. Determine whether legacy data rows still exist and whether the old token verifier can safely authorize export.
3. Write tests for valid, invalid, revoked, rate-limited, and cross-owner legacy credentials.
4. Test a full migration with a disposable dataset, including pagination, duplicate handling, interrupted retries, and export preservation.
5. Verify new vault create/restore/update with the official BIP-39 adapter and the existing SDK.
6. Add visual regression checks proving the existing guest pages are visually unchanged.
7. Obtain explicit approval before any live production read bridge, database mutation, deployment, merge, or deletion.

## Current status

This plan does not claim that legacy server data has been recovered. The onboarding, save, and recent pages now use the encrypted Guest Vault flow on the feature branch, and the extension uses local-only saving/export. The main dashboard integration and extension JSON import are still pending.


## Read-only inspection findings — 2026-12-08

The target AQX Favorites Supabase project (`xbraxyhqniykvgrtcfkh`) was inspected using read-only project metadata, function-source retrieval, and SELECT queries. No production writes or deployments were performed.

- The deployed `aqx-favorites-guest` Edge Function is ACTIVE at version 31, but its entire handler returns HTTP 410 with `SERVICE_RETIRED`. It contains no token verifier, read route, export route, or database access logic. Its current function configuration reports `verify_jwt=true`.
- The current project contains no legacy guest-favorites tables or views. The only database objects matching guest/vault names are `private.guest_vaults` and `private.guest_vault_attempts`.
- Exact read-only counts at inspection time: `private.guest_vaults = 0` and `private.guest_vault_attempts = 0`.
- The current Guest Vault API is deployed as version 10 and uses encrypted blobs addressed by vault UUID, an access-key hash, ciphertext, nonce, salt, and revision. It does not expose a legacy `/items` export interface.

### Consequence

There is no supported legacy server-side export path visible in this Supabase project, and no legacy guest rows remain in its current database schema. Therefore a migration bridge against this project cannot recover old guest cloud favorites as things stand. Do not build a privileged export endpoint against guessed tables, do not reinterpret old browser tokens as vault credentials, and do not tell users their old cloud favorites are recoverable from this project.

Potential remaining recovery sources are limited to:
1. browser-local cached/exported data on the user's own device, if it exists and can be safely parsed; or
2. a separate historical backup/project not yet inspected and explicitly identified by the owner.

The new Guest Vault tables are currently empty in this project; this is an observation at the time of the read-only count, not a promise that future vaults will remain empty.


## Implementation progress — 2026-12-08

The legacy storage inspection above is complete. The first browser-page integration slice is now implemented on the feature branch:

- `guest/onboarding.html` now creates a new encrypted Guest Vault or restores one using the vault UUID plus the 24-word BIP-39 phrase.
- Remember-this-device uses the existing IndexedDB trusted-device helper. Only the vault UUID is stored in localStorage; the recovery phrase and plaintext access key are not persisted.
- The recovery QR is an offline text payload containing the vault ID and phrase. It is not a URL and is not sent as a request or referrer.
- `guest/save.html` now saves through the encrypted Guest Vault favorites adapter.
- `guest/recent.html` now reads the latest items from that encrypted payload.
- The old guest session, guest token, and retired `/items` calls have been removed from these three page flows.
- A static contract test and syntax checks were added to CI; run `47998941071` passed all steps, including Chromium trusted-device, extension export, and the new web-page contract tests.

### Still not complete

- The main `guest/index.html` dashboard has not yet been connected to the new encrypted favorites adapter.
- The browser extension's local JSON export is not yet importable through its UI into Guest Vault.
- The new browser bridge currently imports pinned BIP-39 modules from `esm.sh`; before production release, vendor/bundle this dependency locally and verify integrity/CSP behavior.
- Live Supabase browser E2E, full visual regression, accessibility review, independent crypto review, and production deployment remain outstanding.
- This remains a draft feature branch. No merge or production deployment is authorized by this work.
