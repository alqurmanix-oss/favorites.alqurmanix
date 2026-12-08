/**
 * AQX Guest Vault — trusted-device helper (v1 preview).
 * Stores the 32-byte BIP-39 entropy encrypted with a non-extractable,
 * origin-scoped AES-GCM CryptoKey persisted by IndexedDB structured clone.
 * Recovery phrase is never persisted. At-rest protection only: same-origin
 * XSS or malware running as the user can still request decryption.
 */
(function (root) {
  "use strict";
  const DB_NAME = "aqx-guest-trusted-device-v1";
  const DB_VERSION = 1;
  const DEVICE_STORE = "devices";
  const KEY_STORE = "device-keys";
  const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const encoder = new TextEncoder();

  function requireBrowser(env) {
    const idb = env && env.indexedDB || root.indexedDB;
    const webCrypto = env && env.crypto || root.crypto;
    if (!idb || !webCrypto || !webCrypto.subtle) throw new Error("TRUSTED_DEVICE_UNSUPPORTED");
    return { idb, webCrypto };
  }
  function normalizePhrase(value) {
    if (typeof value !== "string") throw new TypeError("RECOVERY_PHRASE_REQUIRED");
    const phrase = value.normalize("NFKD").trim().toLowerCase().split(/\s+/u).join(" ");
    if (phrase.split(" ").length !== 24) throw new TypeError("RECOVERY_PHRASE_INVALID");
    return phrase;
  }
  function openDb(idb) {
    return new Promise((resolve, reject) => {
      const request = idb.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DEVICE_STORE)) db.createObjectStore(DEVICE_STORE, { keyPath: "vaultId" });
        if (!db.objectStoreNames.contains(KEY_STORE)) db.createObjectStore(KEY_STORE, { keyPath: "vaultId" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("TRUSTED_DEVICE_DB_OPEN_FAILED"));
      request.onblocked = () => reject(new Error("TRUSTED_DEVICE_DB_BLOCKED"));
    });
  }
  function transaction(db, stores, mode, work) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let result;
      try { result = work(tx); } catch (error) { reject(error); return; }
      tx.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
      tx.onerror = () => reject(tx.error || new Error("TRUSTED_DEVICE_DB_TRANSACTION_FAILED"));
      tx.onabort = () => reject(tx.error || new Error("TRUSTED_DEVICE_DB_TRANSACTION_ABORTED"));
    });
  }
  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("TRUSTED_DEVICE_DB_REQUEST_FAILED"));
    });
  }
  function toBase64(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return root.btoa(binary);
  }
  function fromBase64(value) {
    const raw = root.atob(value);
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  }
  function validateVaultId(value) {
    const id = String(value || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw new TypeError("INVALID_VAULT_ID");
    return id;
  }
  function requireBip39(bip39) {
    if (!bip39 || typeof bip39.mnemonicToEntropy !== "function" || typeof bip39.entropyToMnemonic !== "function") throw new Error("BIP39_ADAPTER_REQUIRED");
    return bip39;
  }

  async function saveTrustedDevice(options) {
    const opts = options || {};
    const { idb, webCrypto } = requireBrowser(opts.environment);
    const vaultId = validateVaultId(opts.vaultId);
    const phrase = normalizePhrase(opts.recoveryPhrase);
    const bip39 = requireBip39(opts.bip39);
    const accessKey = await bip39.mnemonicToEntropy(phrase);
    if (!(accessKey instanceof Uint8Array) || accessKey.length !== 32) throw new Error("INVALID_BIP39_ENTROPY");
    const db = await openDb(idb);
    try {
      const key = await webCrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      const iv = new Uint8Array(12);
      webCrypto.getRandomValues(iv);
      const additionalData = encoder.encode("AQX-TRUSTED-DEVICE-v1:" + vaultId);
      const ciphertext = new Uint8Array(await webCrypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData, tagLength: 128 }, key, accessKey
      ));
      const now = Date.now();
      const ttl = Number.isSafeInteger(opts.ttlMs) && opts.ttlMs > 0 ? opts.ttlMs : DEFAULT_TTL_MS;
      const record = { vaultId, label: String(opts.label || "هذا الجهاز").slice(0, 80), iv: toBase64(iv), encryptedAccessKey: toBase64(ciphertext),
        createdAt: now, lastUsedAt: now, expiresAt: now + ttl, version: 1 };
      await transaction(db, [DEVICE_STORE, KEY_STORE], "readwrite", tx => {
        tx.objectStore(DEVICE_STORE).put(record);
        tx.objectStore(KEY_STORE).put({ vaultId, key });
      });
      return { saved: true, vaultId, expiresAt: record.expiresAt };
    } finally {
      db.close();
      accessKey.fill(0);
    }
  }

  async function withTrustedDevice(options) {
    const opts = options || {};
    const { idb, webCrypto } = requireBrowser(opts.environment);
    const vaultId = validateVaultId(opts.vaultId);
    const bip39 = requireBip39(opts.bip39);
    if (typeof opts.run !== "function") throw new Error("TRUSTED_DEVICE_CALLBACK_REQUIRED");
    const db = await openDb(idb);
    try {
      const deviceTx = db.transaction(DEVICE_STORE, "readonly");
      const keyTx = db.transaction(KEY_STORE, "readonly");
      const [record, keyRecord] = await Promise.all([
        requestResult(deviceTx.objectStore(DEVICE_STORE).get(vaultId)),
        requestResult(keyTx.objectStore(KEY_STORE).get(vaultId))
      ]);
      if (!record || !keyRecord || !keyRecord.key || record.version !== 1) throw new Error("TRUSTED_DEVICE_NOT_FOUND");
      if (!Number.isFinite(record.expiresAt) || record.expiresAt <= Date.now()) {
        await transaction(db, [DEVICE_STORE, KEY_STORE], "readwrite", tx => {
          tx.objectStore(DEVICE_STORE).delete(vaultId);
          tx.objectStore(KEY_STORE).delete(vaultId);
        });
        throw new Error("TRUSTED_DEVICE_EXPIRED");
      }
      let accessKey;
      try {
        const plaintext = await webCrypto.subtle.decrypt({
          name: "AES-GCM", iv: fromBase64(record.iv),
          additionalData: encoder.encode("AQX-TRUSTED-DEVICE-v1:" + vaultId), tagLength: 128
        }, keyRecord.key, fromBase64(record.encryptedAccessKey));
        accessKey = new Uint8Array(plaintext);
      } catch (_) { throw new Error("TRUSTED_DEVICE_DECRYPT_FAILED"); }
      if (accessKey.length !== 32) { accessKey.fill(0); throw new Error("TRUSTED_DEVICE_KEY_INVALID"); }
      try {
        const phrase = normalizePhrase(await bip39.entropyToMnemonic(accessKey));
        const result = await opts.run(Object.freeze({ vaultId, recoveryPhrase: phrase }));
        await transaction(db, [DEVICE_STORE], "readwrite", tx => {
          tx.objectStore(DEVICE_STORE).put({ ...record, lastUsedAt: Date.now() });
        });
        return result;
      } finally { accessKey.fill(0); }
    } finally { db.close(); }
  }

  async function restoreTrustedDevice(options) {
    const opts = options || {};
    requireBrowser(opts.environment);
    if (!opts.vault || typeof opts.vault.restoreVault !== "function") throw new Error("GUEST_VAULT_SDK_REQUIRED");
    return withTrustedDevice({
      ...opts,
      run: ({ vaultId, recoveryPhrase }) => opts.vault.restoreVault(vaultId, recoveryPhrase)
    });
  }

  async function listTrustedDevices(options) {
    const opts = options || {};
    const { idb } = requireBrowser(opts.environment);
    const db = await openDb(idb);
    try {
      const records = await requestResult(db.transaction(DEVICE_STORE, "readonly").objectStore(DEVICE_STORE).getAll());
      const now = Date.now();
      const valid = [];
      const expired = [];
      for (const record of records || []) {
        if (!record || typeof record.vaultId !== "string") continue;
        if (!Number.isFinite(record.expiresAt) || record.expiresAt <= now) expired.push(record.vaultId);
        else valid.push({
          vaultId: record.vaultId,
          label: String(record.label || "هذا الجهاز"),
          createdAt: record.createdAt,
          lastUsedAt: record.lastUsedAt,
          expiresAt: record.expiresAt
        });
      }
      if (expired.length) {
        await transaction(db, [DEVICE_STORE, KEY_STORE], "readwrite", tx => {
          for (const vaultId of expired) {
            tx.objectStore(DEVICE_STORE).delete(vaultId);
            tx.objectStore(KEY_STORE).delete(vaultId);
          }
        });
      }
      return valid;
    } finally { db.close(); }
  }

  async function revokeTrustedDevice(options) {
    const opts = options || {};
    const { idb } = requireBrowser(opts.environment);
    const vaultId = validateVaultId(opts.vaultId);
    const db = await openDb(idb);
    try {
      await transaction(db, [DEVICE_STORE, KEY_STORE], "readwrite", tx => {
        tx.objectStore(DEVICE_STORE).delete(vaultId);
        tx.objectStore(KEY_STORE).delete(vaultId);
      });
      return { revoked: true, vaultId };
    } finally { db.close(); }
  }

  root.AQXTrustedDevice = Object.freeze({
    saveTrustedDevice, restoreTrustedDevice, withTrustedDevice, listTrustedDevices, revokeTrustedDevice,
    version: "1.1.0-preview", defaultTtlMs: DEFAULT_TTL_MS
  });
  if (typeof module !== "undefined" && module.exports) module.exports = root.AQXTrustedDevice;
})(typeof globalThis !== "undefined" ? globalThis : this);
