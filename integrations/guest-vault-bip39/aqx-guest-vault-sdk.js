/**
 * AQX Guest Vault SDK — browser module (technical preview)
 *
 * Requires a trusted BIP-39 adapter supplied by the host application:
 *   { entropyToMnemonic(Uint8Array), mnemonicToEntropy(string) }
 * The adapter must implement the official BIP-39 English word list/checksum.
 * This SDK never stores the recovery phrase or the raw vault access key.
 * Never place a Supabase secret/service-role key in browser code.
 */
(function (root) {
  "use strict";

  const DEFAULT_API_URL = "https://xbraxyhqniykvgrtcfkh.supabase.co/functions/v1/aqx-guest-vault-api";
  const PBKDF2_ITERATIONS = 310000;
  const CRYPTO_VERSION = 1;
  const MAX_PLAINTEXT_BYTES = 2 * 1024 * 1024 - 64;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });

  function bytesToBase64(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }
  function base64ToBytes(value) {
    const raw = atob(value);
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  }
  function randomBytes(length) {
    const out = new Uint8Array(length);
    crypto.getRandomValues(out);
    return out;
  }
  function equalBytes(a, b) {
    if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  }
  function normalizeMnemonic(value) {
    if (typeof value !== "string") throw new TypeError("A 24-word recovery phrase is required.");
    const phrase = value.normalize("NFKD").trim().toLowerCase().split(/\s+/u).join(" ");
    if (phrase.split(" ").length !== 24) throw new TypeError("Recovery phrase must contain exactly 24 words.");
    return phrase;
  }
  function requireBip39(adapter) {
    if (!adapter || typeof adapter.entropyToMnemonic !== "function" || typeof adapter.mnemonicToEntropy !== "function") {
      throw new Error("BIP39_ADAPTER_REQUIRED: supply a vetted BIP-39 implementation; do not use a homemade word list.");
    }
    return adapter;
  }
  async function deriveAesKey(mnemonic, salt) {
    const material = await crypto.subtle.importKey("raw", encoder.encode(normalizeMnemonic(mnemonic)), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt: concatBytes(encoder.encode("AQX-GUEST-VAULT-v1\0"), salt), iterations: PBKDF2_ITERATIONS },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }
  function concatBytes(a, b) {
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0); out.set(b, a.length);
    return out;
  }
  async function encryptPayload(payload, mnemonic, salt, nonce) {
    const plain = encoder.encode(JSON.stringify(payload));
    if (plain.byteLength > MAX_PLAINTEXT_BYTES) throw new RangeError("VAULT_PAYLOAD_TOO_LARGE");
    const key = await deriveAesKey(mnemonic, salt);
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, key, plain));
    return cipher;
  }
  async function decryptPayload(cipher, mnemonic, salt, nonce) {
    const key = await deriveAesKey(mnemonic, salt);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, key, cipher);
    return JSON.parse(decoder.decode(plain));
  }

  function create(options) {
    const config = options || {};
    const apiUrl = String(config.apiUrl || DEFAULT_API_URL).replace(/\/+$/, "");
    const apiKey = String(config.publishableKey || "");
    const bip39 = requireBip39(config.bip39);
    if (!apiKey) throw new Error("SUPABASE_PUBLISHABLE_KEY_REQUIRED");

    async function request(path, method, body, accessKey) {
      const headers = { "apikey": apiKey };
      if (body) headers["Content-Type"] = "application/json";
      if (accessKey) headers["x-vault-access"] = bytesToBase64(accessKey);
      const response = await fetch(apiUrl + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store", credentials: "omit" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(result.error || "AQX_GUEST_VAULT_REQUEST_FAILED");
        error.status = response.status;
        throw error;
      }
      return result;
    }

    async function createVault(payload) {
      if (!payload || typeof payload !== "object") throw new TypeError("Vault payload must be an object.");
      const accessKey = randomBytes(32);
      const phrase = await bip39.entropyToMnemonic(accessKey);
      const normalized = normalizeMnemonic(phrase);
      const recoveredEntropy = await bip39.mnemonicToEntropy(normalized);
      if (!equalBytes(accessKey, recoveredEntropy)) throw new Error("BIP39_ADAPTER_ROUNDTRIP_FAILED");
      const salt = randomBytes(16);
      const nonce = randomBytes(12);
      const ciphertext = await encryptPayload(payload, normalized, salt, nonce);
      const vaultId = crypto.randomUUID();
      await request("/vaults", "POST", {
        vault_id: vaultId,
        access_key: bytesToBase64(accessKey),
        ciphertext: bytesToBase64(ciphertext),
        nonce: bytesToBase64(nonce),
        salt: bytesToBase64(salt)
      });
      // The caller must show and safely record this phrase. It is never persisted here.
      return { vaultId, recoveryPhrase: normalized, revision: 1, cryptoVersion: CRYPTO_VERSION };
    }

    async function restoreVault(vaultId, recoveryPhrase) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(vaultId))) throw new TypeError("INVALID_VAULT_ID");
      const phrase = normalizeMnemonic(recoveryPhrase);
      const accessKey = await bip39.mnemonicToEntropy(phrase);
      if (!(accessKey instanceof Uint8Array) || accessKey.length !== 32) throw new Error("INVALID_BIP39_ENTROPY");
      const result = await request("/vaults/" + encodeURIComponent(vaultId), "GET", null, accessKey);
      if (result.crypto_version !== CRYPTO_VERSION) throw new Error("UNSUPPORTED_VAULT_CRYPTO_VERSION");
      const payload = await decryptPayload(base64ToBytes(result.ciphertext), phrase, base64ToBytes(result.salt), base64ToBytes(result.nonce));
      return { vaultId, payload, revision: Number(result.revision), cryptoVersion: result.crypto_version };
    }

    async function updateVault(vaultId, recoveryPhrase, payload, expectedRevision) {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new TypeError("EXPECTED_REVISION_REQUIRED");
      const phrase = normalizeMnemonic(recoveryPhrase);
      const accessKey = await bip39.mnemonicToEntropy(phrase);
      if (!(accessKey instanceof Uint8Array) || accessKey.length !== 32) throw new Error("INVALID_BIP39_ENTROPY");
      const salt = randomBytes(16);
      const nonce = randomBytes(12);
      const ciphertext = await encryptPayload(payload, phrase, salt, nonce);
      const result = await request("/vaults/" + encodeURIComponent(vaultId), "PUT", {
        ciphertext: bytesToBase64(ciphertext), nonce: bytesToBase64(nonce), salt: bytesToBase64(salt),
        crypto_version: CRYPTO_VERSION, expected_revision: expectedRevision
      }, accessKey);
      return { updated: result.updated === true, revision: Number(result.revision) };
    }

    return Object.freeze({ createVault, restoreVault, updateVault });
  }

  root.AQXGuestVault = Object.freeze({ create, version: "0.1.0-preview", crypto: Object.freeze({ cipher: "AES-256-GCM", kdf: "PBKDF2-SHA-256", iterations: PBKDF2_ITERATIONS, version: CRYPTO_VERSION }) });
})(typeof window !== "undefined" ? window : globalThis);