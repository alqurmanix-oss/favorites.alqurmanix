const assert = require("node:assert/strict");
const trusted = require("./aqx-trusted-device.js");

assert.equal(trusted.version, "1.1.0-preview");
assert.equal(trusted.defaultTtlMs, 30 * 24 * 60 * 60 * 1000);
assert.equal(typeof trusted.saveTrustedDevice, "function");
assert.equal(typeof trusted.restoreTrustedDevice, "function");
assert.equal(typeof trusted.withTrustedDevice, "function");
assert.equal(typeof trusted.listTrustedDevices, "function");
assert.equal(typeof trusted.revokeTrustedDevice, "function");

(async () => {
  await assert.rejects(
    trusted.saveTrustedDevice({ vaultId: "bad-id", recoveryPhrase: "a ".repeat(24), bip39: {} }),
    /TRUSTED_DEVICE_UNSUPPORTED/
  );
  await assert.rejects(
    trusted.restoreTrustedDevice({ vaultId: "bad-id", bip39: {}, vault: {} }),
    /TRUSTED_DEVICE_UNSUPPORTED/
  );
  await assert.rejects(
    trusted.withTrustedDevice({ vaultId: "bad-id", bip39: {}, run: async () => true }),
    /TRUSTED_DEVICE_UNSUPPORTED/
  );
  await assert.rejects(
    trusted.listTrustedDevices(),
    /TRUSTED_DEVICE_UNSUPPORTED/
  );
  await assert.rejects(
    trusted.revokeTrustedDevice({ vaultId: "bad-id" }),
    /TRUSTED_DEVICE_UNSUPPORTED/
  );
  console.log("PASS: exports, default TTL, and fail-closed behavior when secure browser storage is unavailable");
  console.log("NOTE: real IndexedDB CryptoKey persistence and WebCrypto round-trip still require browser integration tests.");
})().catch(error => { console.error(error); process.exitCode = 1; });
