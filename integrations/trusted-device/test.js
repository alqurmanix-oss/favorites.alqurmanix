const assert = require("node:assert/strict");
const trusted = require("./aqx-trusted-device.js");

assert.equal(trusted.version, "1.0.0-preview");
assert.equal(trusted.defaultTtlMs, 30 * 24 * 60 * 60 * 1000);

(async () => {
  await assert.rejects(
    trusted.saveTrustedDevice({ vaultId: "bad-id", recoveryPhrase: "a ".repeat(24), bip39: {} }),
    /TRUSTED_DEVICE_UNSUPPORTED/
  );
  await assert.rejects(
    trusted.restoreTrustedDevice({ vaultId: "bad-id", bip39: {}, vault: {} }),
    /TRUSTED_DEVICE_UNSUPPORTED/
  );
  console.log("PASS: module loads, version/TTL constants, unsupported-environment fail-closed behavior");
  console.log("NOTE: IndexedDB CryptoKey persistence and WebCrypto round-trip require real-browser integration tests.");
})().catch(error => { console.error(error); process.exitCode = 1; });
