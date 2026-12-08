# AQX Guest Vault — Trusted Device helper (1.1.0 preview)

Optional local remembered-device convenience for the existing AQX Guest Vault SDK 0.1.0-preview. This is not a guest login, authentication session, or server-side session.

## Security behavior

- A vault is located by its non-secret UUID `vaultId`; the 24-word recovery phrase remains the cross-device recovery method.
- The helper converts the phrase to the existing 32-byte BIP-39 entropy/access key in memory.
- It encrypts that key using AES-256-GCM with a non-extractable Web Crypto key persisted through IndexedDB structured cloning.
- Neither the phrase nor plaintext access key is written to localStorage, sessionStorage, cookies, or IndexedDB.
- Default trusted-device lifetime: 30 days. Expired entries are removed when the list is read or a vault is opened.
- Users can inspect remembered vault metadata and explicitly revoke a device record.
- Unsupported browsers fail closed. There is no plaintext fallback.

## API

Load the AQX Guest Vault SDK, its pinned official BIP-39 adapter, and this helper.

```js
const vault = AQXGuestVault.create({ publishableKey, bip39 });

// After createVault() and after the user confirms saving BOTH vaultId and phrase:
await AQXTrustedDevice.saveTrustedDevice({
  vaultId: created.vaultId,
  recoveryPhrase: created.recoveryPhrase,
  bip39,
  label: "هاتف المستخدم"
});

// On a later visit, use the local remembered-device helper to keep the recovered phrase in memory
// while creating/using the favorites adapter. Do not persist the callback phrase:
const devices = await AQXTrustedDevice.listTrustedDevices();
const result = await AQXTrustedDevice.useTrustedDevice({
  vaultId: devices[0].vaultId,
  bip39,
  run: async ({ vaultId, recoveryPhrase }) => {
    const favorites = createGuestFavorites({ vault, vaultId, recoveryPhrase });
    return favorites.list();
  }
});

// A one-time restore helper is also available:
const restored = await AQXTrustedDevice.restoreTrustedDevice({
  vaultId: devices[0].vaultId,
  bip39,
  vault
});

// Forget this device for this vault:
await AQXTrustedDevice.revokeTrustedDevice({ vaultId: devices[0].vaultId });
```

`vault` is the SDK instance returned by `AQXGuestVault.create(...)`; it exposes `restoreVault(vaultId, recoveryPhrase)`. The helper reconstructs the phrase in memory from the encrypted entropy. `useTrustedDevice` passes it only to the supplied callback so an app can use its in-memory favorites adapter; this is a local operation only, not a guest session. The phrase must not be persisted or logged. `restoreTrustedDevice` is the convenience wrapper for a one-time SDK restore. Neither method alters the Guest Vault encryption/KDF format.

## Recovery requirements

The current Guest Vault API requires BOTH the UUID `vaultId` and the 24-word phrase. Preserve them together in the user's recovery card/QR/export. The UUID alone is not an access credential; the phrase alone cannot locate the vault.

## Limitations

This is at-rest protection, not hardware-backed authentication. Same-origin XSS, malicious extensions, or malware running as the user may invoke the non-extractable key. Use HTTPS, strict CSP, dependency pinning, and XSS prevention. IndexedDB CryptoKey structured-clone behavior must be tested on supported real browsers before production.

## Test

`node --check aqx-trusted-device.js && node test.js` runs syntax and fail-closed smoke checks. It does not replace browser integration tests.
