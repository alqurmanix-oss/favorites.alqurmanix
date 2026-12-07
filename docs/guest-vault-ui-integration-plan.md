# AQX Guest Vault UI Integration Plan

Status: implementation plan only. No production deployment and no changes to existing HTML/CSS or the default branch.

## Verified current contracts

- Active server function: `aqx-guest-vault-api`, version 10, `verify_jwt=false`.
- SDK available in the project library: `aqx-guest-vault-sdk-0.2.0-preview.js`.
- SDK public methods: `createVault(payload)`, `restoreVault(vaultId, recoveryPhrase)`, `updateVault(vaultId, recoveryPhrase, payload, expectedRevision)`, `deleteVault(vaultId, recoveryPhrase)`.
- Server routes: `POST /vaults`, `GET /vaults/{uuid}`, `PUT /vaults/{uuid}`, `DELETE /vaults/{uuid}`.
- Browser requests require the Supabase publishable key in `apikey`; vault access is supplied as `x-vault-access` by the SDK. No legacy guest token header is accepted.
- The encrypted payload is AES-256-GCM; the SDK derives the key from a 24-word BIP-39 phrase using PBKDF2-HMAC-SHA256 (310,000 iterations, crypto version 1).

## Legacy UI incompatibilities

The current `guest/onboarding.html` still expects the retired `aqx-favorites-guest` routes (`/guest/session`, `/guest/device/trust`, `/guest/recovery-key`, and `/items`) and a short opaque token. Those routes and token format are not compatible with Guest Vault.

The current `guest/save.html`, `guest/recent.html`, and `browser-extension/background.js` also call the retired `/items` API with `x-aqx-guest-token`. Merely changing the base URL would be incorrect.

## Required client behavior

1. Preserve the existing page markup, CSS, layout, typography, colors, and visible control positions.
2. Replace only the old JavaScript behavior with a shared Guest Vault client module.
3. Store the vault UUID separately from the recovery phrase. The UUID is an identifier, not an authentication secret.
4. Never put the 24-word recovery phrase or raw access key in localStorage, URLs, analytics, logs, or extension sync.
5. Do not auto-delete a Guest Vault after account migration. Keep it until the user separately requests deletion.
6. A QR code must not silently expose the recovery phrase. It may carry the vault UUID; the user must enter the recovery phrase separately on a new device.
7. Save/recent actions must restore and decrypt the payload locally, update the payload with optimistic revision control, and handle HTTP 409 revision conflicts without overwriting newer data.
8. The guest payload should use a versioned shape, for example:
   `{ schema_version: 1, favorites: [], collections: [] }`.
9. Existing short legacy guest tokens cannot be converted into the new vault format by changing headers. The retired API has no verified migration endpoint; do not claim automatic recovery of legacy-only data.
10. The browser extension needs its own secure unlock/device-key design. Do not copy a recovery phrase into `chrome.storage.local` as a shortcut.

## Device persistence decision required before UI integration

The current pages assume that a trusted device can silently reuse a long-lived token. Guest Vault intentionally has a human recovery phrase and does not persist it in the SDK. Before enabling seamless repeat saves, implement and review a device-bound key-wrapping mechanism (non-extractable WebCrypto key stored via IndexedDB, with explicit unlock/recovery behavior) or require the user to unlock with the recovery phrase for each browser session. Do not silently choose plaintext persistent storage.

## Validation gates

- Unit tests with the pinned official BIP-39 implementation and published vectors.
- Mocked tests for create/restore/update, payload schema validation, revision conflicts, and no secret persistence.
- Browser tests for onboarding, save, recent list, offline behavior, and recovery on a second device.
- Live HTTPS tests against a dedicated test vault only after the above pass.
- Verify visual regression: no HTML/CSS/layout changes.
- Production deployment remains blocked until tests and explicit review are complete.

## Scope of this branch

This document records the verified integration contract and blockers. It does not modify the live Edge Function, production database, existing UI files, or `main`.
