/**
 * AQX Guest Favorites adapter — encrypted Guest Vault payload.
 * Keeps the recovery phrase only in this instance's memory.
 * Does not write to localStorage, cookies, or browser storage.
 */
const FORMAT = "aqx-guest-favorites";
const SCHEMA_VERSION = 1;

function canonicalizeUrl(value) {
  if (typeof value !== "string" || value.length > 2048) throw new TypeError("INVALID_FAVORITE_URL");
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new TypeError("INVALID_FAVORITE_URL");
  }
  url.hash = "";
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
  return url.href;
}

function emptyPayload() {
  return { format: FORMAT, schema_version: SCHEMA_VERSION, items: [], collections: [], metadata: {} };
}

function validatePayload(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("GUEST_VAULT_PAYLOAD_INVALID");
  if (value.format !== FORMAT || value.schema_version !== SCHEMA_VERSION) throw new Error("GUEST_VAULT_SCHEMA_UNSUPPORTED");
  if (!Array.isArray(value.items) || !Array.isArray(value.collections)) throw new Error("GUEST_VAULT_PAYLOAD_INVALID");
  return {
    format: FORMAT,
    schema_version: SCHEMA_VERSION,
    items: value.items,
    collections: value.collections,
    metadata: value.metadata && typeof value.metadata === "object" && !Array.isArray(value.metadata) ? value.metadata : {}
  };
}

export function createGuestFavorites(options) {
  const opts = options || {};
  const vault = opts.vault;
  const vaultId = String(opts.vaultId || "");
  const recoveryPhrase = String(opts.recoveryPhrase || "");
  if (!vault || typeof vault.restoreVault !== "function" || typeof vault.updateVault !== "function") {
    throw new TypeError("GUEST_VAULT_SDK_REQUIRED");
  }
  if (!vaultId || !recoveryPhrase) throw new TypeError("GUEST_VAULT_CREDENTIALS_REQUIRED");

  let payload = null;
  let revision = Number.isSafeInteger(opts.revision) && opts.revision > 0 ? opts.revision : null;
  let loading = null;

  async function ensureLoaded() {
    if (payload) return;
    if (!loading) {
      loading = (async () => {
        const restored = await vault.restoreVault(vaultId, recoveryPhrase);
        payload = validatePayload(restored.payload);
        revision = Number(restored.revision);
        if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("GUEST_VAULT_REVISION_INVALID");
      })();
    }
    try { await loading; } finally { loading = null; }
  }

  async function commit(nextPayload) {
    await ensureLoaded();
    const result = await vault.updateVault(vaultId, recoveryPhrase, nextPayload, revision);
    if (!result || result.updated !== true || !Number.isSafeInteger(Number(result.revision))) {
      throw new Error("GUEST_VAULT_UPDATE_FAILED");
    }
    payload = nextPayload;
    revision = Number(result.revision);
    return { updated: true, revision };
  }

  return Object.freeze({
    vaultId,
    async list() {
      await ensureLoaded();
      return payload.items.slice().sort((a, b) => String(b.saved_at || "").localeCompare(String(a.saved_at || "")));
    },
    async snapshot() {
      await ensureLoaded();
      return { payload: structuredClone(payload), revision };
    },
    async add(item) {
      await ensureLoaded();
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new TypeError("INVALID_FAVORITE_ITEM");
      const originalUrl = String(item.original_url || item.url || "");
      const canonicalUrl = canonicalizeUrl(item.canonical_url || originalUrl);
      const now = new Date().toISOString();
      const existingIndex = payload.items.findIndex(entry => {
        try { return canonicalizeUrl(entry.canonical_url || entry.original_url || entry.url) === canonicalUrl; }
        catch { return false; }
      });
      const previous = existingIndex >= 0 ? payload.items[existingIndex] : null;
      const nextItem = {
        ...item,
        id: previous?.id || String(item.id || crypto.randomUUID()),
        original_url: canonicalizeUrl(originalUrl),
        canonical_url: canonicalUrl,
        title: String(item.title || new URL(originalUrl).hostname).slice(0, 500),
        saved_at: previous?.saved_at || item.saved_at || now,
        updated_at: now
      };
      const items = payload.items.slice();
      if (existingIndex >= 0) items[existingIndex] = nextItem;
      else items.push(nextItem);
      await commit({ ...payload, items });
      return { item: nextItem, duplicate: existingIndex >= 0, revision };
    },
    async remove(idOrUrl) {
      await ensureLoaded();
      const target = String(idOrUrl || "");
      let canonical = null;
      try { canonical = canonicalizeUrl(target); } catch { /* treat as item id */ }
      const items = payload.items.filter(item => item.id !== target && !(canonical && canonicalizeUrl(item.canonical_url || item.original_url) === canonical));
      if (items.length === payload.items.length) return { removed: false, revision };
      await commit({ ...payload, items });
      return { removed: true, revision };
    },
    async updateCollections(collections) {
      await ensureLoaded();
      if (!Array.isArray(collections)) throw new TypeError("INVALID_COLLECTIONS");
      await commit({ ...payload, collections: structuredClone(collections) });
      return { updated: true, revision };
    },
    get revision() { return revision; }
  });
}

export async function createNewGuestFavorites(options) {
  const opts = options || {};
  if (!opts.vault || typeof opts.vault.createVault !== "function") throw new TypeError("GUEST_VAULT_SDK_REQUIRED");
  const created = await opts.vault.createVault(emptyPayload());
  const favorites = createGuestFavorites({
    vault: opts.vault,
    vaultId: created.vaultId,
    recoveryPhrase: created.recoveryPhrase,
    revision: created.revision
  });
  return Object.freeze({ ...favorites, vaultId: created.vaultId, recoveryPhrase: created.recoveryPhrase, revision: created.revision });
}
