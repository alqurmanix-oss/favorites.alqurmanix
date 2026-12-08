# Guest UI migration map — preserve existing presentation

This document records the safe integration sequence. It does not change any HTML/CSS or production page.

## Existing legacy assumptions to remove from JavaScript
- `guest/onboarding.html` uses the retired `aqx-favorites-guest` API and routes such as `/guest/session`, `/guest/recovery-key`, and `/guest/device/trust`.
- `guest/save.html` sends `x-aqx-guest-token` to the retired `/items` route.
- `guest/recent.html` reads the retired `/items` route and expects legacy item records.
- These values are not compatible with the encrypted Guest Vault API. The old onboarding flow also contains guest-session and device-token concepts; those are legacy-only and must be removed, not recreated.

## New SDK contract
Use the existing `AQXGuestVault` SDK with a vetted BIP-39 adapter:
- `createVault(payload)` returns `{ vaultId, recoveryPhrase, revision, cryptoVersion }`.
- `restoreVault(vaultId, recoveryPhrase)` returns `{ vaultId, payload, revision, cryptoVersion }`.
- `updateVault(vaultId, recoveryPhrase, payload, expectedRevision)` returns `{ updated, revision }`.
- API path: `/vaults` and `/vaults/{vaultId}`; access header is `x-vault-access` internally handled by SDK.
- Current API requires the vault UUID AND the 24-word recovery phrase for cross-device recovery.

## Trusted-device lifecycle
1. Create a vault and show the recovery bundle (UUID + 24 words).
2. Require an explicit confirmation that the user saved the recovery bundle.
3. Offer “remember this device”; only then call `saveTrustedDevice`.
4. On a later visit, call `listTrustedDevices` and offer the remembered vault.
5. Use `withTrustedDevice` to reconstruct the phrase in memory and run the favorites adapter inside its callback; use `restoreTrustedDevice` only for one-time restore checks. Never persist or log the callback phrase.
6. “Forget this device” calls `revokeTrustedDevice`; this is local revocation only.
7. On a different browser/device, require the full recovery bundle, then optionally trust that device.

## Storage rules
- The vault UUID is non-secret metadata and may be stored for convenience.
- Do not store the recovery phrase or plaintext 32-byte access key in localStorage, sessionStorage, cookies, URL parameters, analytics, or logs.
- The trusted-device helper stores encrypted access-key bytes and a non-extractable AES-GCM CryptoKey in IndexedDB.
- The default trusted-device TTL is 30 days.
- No plaintext fallback is allowed if secure browser storage is unavailable.

## UI integration boundaries
- Preserve all existing DOM structure, CSS, typography, colors, spacing, button placement, and responsive behavior.
- Replace only the obsolete JavaScript data flow after the SDK + pinned BIP-39 implementation is bundled and verified.
- Map the current create/recovery controls to the SDK create/restore lifecycle without changing their visual layout.
- Map save/recent data to the encrypted payload structure; do not keep using legacy guest `/items` endpoints.
- Existing legacy guest tokens must not be silently treated as new vault IDs or recovery phrases.
- Never recreate guest sessions, guest login tokens, or server-issued guest device tokens.
- Existing legacy libraries need an explicit migration/compatibility plan; do not overwrite or delete them.

## Release gates before editing existing guest page scripts
- Pin and bundle the official BIP-39 implementation (including the English word list) locally; do not rely on an unpinned runtime CDN.
- Run official BIP-39 vectors and browser tests.
- Test IndexedDB persistence of non-extractable CryptoKeys in supported browsers.
- Test create, restore, update, wrong phrase, stale revision, network interruption, and recovery on a second device against a disposable test vault.
- Review the existing local guest data format and design a non-destructive migration.
- Only then wire the JavaScript into existing pages on this feature branch and run visual regression checks.
