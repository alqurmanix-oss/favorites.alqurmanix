# AQX Guest Vault — pinned BIP-39 integration

- Uses the official English word list from `@scure/bip39`.
- Pins the dependency to exactly `2.4.0` (no floating version range).
- Includes official BIP-39 vector, invalid-checksum rejection, entropy round-trip, concurrent-write, duplicate, URL-validation, and malformed-entry tests.
- The matching Guest Vault browser SDK source is stored beside this package.

## Install and test

```bash
npm install --ignore-scripts --no-audit --no-fund
npm test
```

Commit the generated `package-lock.json` after dependency installation before production release. The dependency is pinned exactly here, but a lockfile is still required for a fully reproducible install.

## Browser integration

Load `aqx-guest-vault-sdk.js` before the application module, then initialize it with:

```js
import { bip39Adapter } from "./aqx-bip39-adapter.js";

const guestVault = window.AQXGuestVault.create({
  publishableKey: window.AQX_SUPABASE_PUBLISHABLE_KEY,
  bip39: bip39Adapter
});
```

Only a Supabase publishable key may be used in browser code. Never expose a service-role key.

## Cryptographic compatibility

The 24-word phrase represents 256-bit BIP-39 entropy. AQX encryption uses its separate, versioned PBKDF2-HMAC-SHA-256 construction (310,000 iterations); it is not the standard BIP-39 seed derivation (PBKDF2-HMAC-SHA-512). Do not change either derivation without a crypto-version migration plan.

## Release boundaries

This package does not edit existing pages, change UI, deploy code, or run live requests against Supabase. Official vectors are wired into CI; real browser IndexedDB CryptoKey tests, disposable-vault HTTPS end-to-end tests, visual regression, and independent cryptographic review remain release gates.
