# AQX Guest Vault — Trusted Device helper (1.0.0 preview)

This module adds an optional remembered-device path without changing Guest Vault's existing cryptographic format or recovery phrase.

## Security behavior

- The 24-word recovery phrase is never persisted.
- The helper derives the existing 32-byte BIP-39 entropy/access key in memory.
- It generates a non-extractable AES-256-GCM CryptoKey and stores it using IndexedDB structured cloning.
- The access key is encrypted with that key before the record is persisted in IndexedDB.
- The default remembered-device lifetime is 30 days. Expired records are deleted when next accessed.
- Revocation removes both the encrypted record and the local CryptoKey.
- If IndexedDB cannot persist a non-extractable CryptoKey, the helper fails closed; it does not fall back to localStorage.

## API

Load this file after the AQX Guest Vault SDK.

    // After creating a vault, and only after the user confirms they saved the phrase:
    await AQXTrustedDevice.saveTrustedDevice({
      vaultId: created.vaultId,
      recoveryPhrase: created.recoveryPhrase,
      bip39
    });

    // On a later visit, offer this as an optional quick-open path:
    const restored = await AQXTrustedDevice.restoreTrustedDevice({
      vaultId: knownVaultId,
      bip39,
      vault // AQXGuestVault.create({ publishableKey, bip39 })
    });

    // User chooses "forget this device":
    await AQXTrustedDevice.revokeTrustedDevice({ vaultId: knownVaultId });

For a new browser/device, use the 24-word recovery phrase to restore normally. After successful recovery, the user may choose to trust that device.

## Important limitation

This protects the key at rest from casual inspection of IndexedDB; it is not hardware-backed authentication and does not protect against same-origin XSS, malicious extensions, or malware running as the user. Do not describe it as protection against those threats. Use HTTPS, a strict CSP, dependency pinning, and XSS prevention. Do not store the phrase, access key, or any service-role key in localStorage, sessionStorage, analytics, or logs.

## Compatibility

Requires a secure context, Web Crypto AES-GCM, IndexedDB, and browser support for structured-cloning non-extractable CryptoKeys. Unsupported browsers must fall back to explicit recovery-phrase entry; never store the key in plaintext.
