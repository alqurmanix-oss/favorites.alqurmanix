/**
 * Browser bridge for the AQX Guest Vault preview.
 * BIP-39 is pinned to @scure/bip39 2.4.0; recovery phrases and raw access
 * keys are never written to browser storage.
 */
import { entropyToMnemonic, mnemonicToEntropy } from "https://esm.sh/@scure/bip39@2.4.0?bundle";
import { wordlist } from "https://esm.sh/@scure/bip39@2.4.0/wordlists/english.js?bundle";
import { createGuestFavorites } from "../integrations/guest-vault-bip39/aqx-guest-favorites-adapter.js";

const API_KEY = "sb_publishable_n9SyjhXYWVPiyl8MDG67Rg_yDN3mcxN";
const bip39 = Object.freeze({
  entropyToMnemonic: entropy => entropyToMnemonic(entropy, wordlist),
  mnemonicToEntropy: phrase => mnemonicToEntropy(phrase, wordlist)
});
const STORAGE_KEY = "aqx_guest_vault_id_v1";

function vaultClient() {
  if (!window.AQXGuestVault || !window.AQXTrustedDevice) {
    throw new Error("تعذر تحميل مكونات الخزنة الآمنة. حدّث الصفحة وحاول مجددًا.");
  }
  return window.AQXGuestVault.create({ publishableKey: API_KEY, bip39 });
}
function normalizePhrase(value) {
  return String(value || "").normalize("NFKD").trim().toLowerCase().split(/\s+/u).join(" ");
}
function validateVaultId(value) {
  const id = String(value || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new TypeError("معرّف الخزنة غير صحيح.");
  }
  return id;
}
async function createVault() {
  const created = await vaultClient().createVault({
    format: "aqx-guest-favorites", schema_version: 1, items: [], collections: [], metadata: {}
  });
  return { vaultId: created.vaultId, recoveryPhrase: created.recoveryPhrase, revision: created.revision };
}
async function restoreVault(vaultId, recoveryPhrase) {
  const id = validateVaultId(vaultId);
  const phrase = normalizePhrase(recoveryPhrase);
  if (phrase.split(" ").length !== 24) throw new TypeError("أدخل عبارة الاسترداد المكوّنة من 24 كلمة.");
  return vaultClient().restoreVault(id, phrase);
}
async function rememberDevice(vaultId, recoveryPhrase) {
  const id = validateVaultId(vaultId);
  const result = await window.AQXTrustedDevice.saveTrustedDevice({
    vaultId: id, recoveryPhrase: normalizePhrase(recoveryPhrase), bip39, label: "هذا الجهاز"
  });
  localStorage.setItem(STORAGE_KEY, id);
  return result;
}
async function withRememberedVault(vaultId, operation) {
  const id = validateVaultId(vaultId || localStorage.getItem(STORAGE_KEY));
  if (typeof operation !== "function") throw new TypeError("VAULT_OPERATION_REQUIRED");
  const vault = vaultClient();
  return window.AQXTrustedDevice.withTrustedDevice({
    vaultId: id, bip39,
    run: ({ recoveryPhrase }) => operation({
      vault,
      favorites: createGuestFavorites({ vault, vaultId: id, recoveryPhrase }),
      vaultId: id
    })
  });
}
async function withRecoveryPhrase(vaultId, recoveryPhrase, operation) {
  const id = validateVaultId(vaultId);
  const phrase = normalizePhrase(recoveryPhrase);
  if (typeof operation !== "function") throw new TypeError("VAULT_OPERATION_REQUIRED");
  const vault = vaultClient();
  return operation({ vault, favorites: createGuestFavorites({ vault, vaultId: id, recoveryPhrase: phrase }), vaultId: id });
}
function currentVaultId() { return localStorage.getItem(STORAGE_KEY) || ""; }
function setCurrentVaultId(vaultId) { localStorage.setItem(STORAGE_KEY, validateVaultId(vaultId)); }
function clearCurrentVaultId() { localStorage.removeItem(STORAGE_KEY); }
async function listRememberedDevices() {
  if (!window.AQXTrustedDevice || typeof window.AQXTrustedDevice.listTrustedDevices !== "function") {
    throw new Error("TRUSTED_DEVICE_UNAVAILABLE");
  }
  return window.AQXTrustedDevice.listTrustedDevices();
}
async function revokeRememberedDevice(vaultId) {
  const id = validateVaultId(vaultId);
  if (!window.AQXTrustedDevice || typeof window.AQXTrustedDevice.revokeTrustedDevice !== "function") {
    throw new Error("TRUSTED_DEVICE_UNAVAILABLE");
  }
  const result = await window.AQXTrustedDevice.revokeTrustedDevice({ vaultId: id });
  if (currentVaultId() === id) clearCurrentVaultId();
  return result;
}

window.AQXGuestVaultApp = Object.freeze({
  createVault, restoreVault, rememberDevice, withRememberedVault,
  withRecoveryPhrase, currentVaultId, setCurrentVaultId, clearCurrentVaultId,
  listRememberedDevices, revokeRememberedDevice
});
