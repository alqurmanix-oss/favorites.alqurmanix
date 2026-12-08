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
  let writeQueue = Promise.resolve();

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
    const result = await vault.updateVault(vaultId, recoveryPhrase, nextPayload, revision);
    if (!result || result.updated !== true || !Number.isSafeInteger(Number(result.revision)) || Number(result.revision) <= revision) {
      throw new Error("GUEST_VAULT_UPDATE_FAILED");
    }
    payload = nextPayload;
    revision = Number(result.revision);
    return { updated: true, revision };
  }

  function mutate(mutator) {
    const operation = writeQueue.then(async () => {
      await ensureLoaded();
      const nextPayload = await mutator(payload);
      if (nextPayload === payload) return { updated: false, revision };
      return commit(nextPayload);
    });
    writeQueue = operation.catch(() => {});
    return operation;
  }

  return Object.freeze({
    vaultId,
    async list() {
      await writeQueue;
      await ensureLoaded();
      return payload.items.slice().sort((a, b) => String(b.saved_at || "").localeCompare(String(a.saved_at || "")));
    },
    async snapshot() {
      await writeQueue;
      await ensureLoaded();
      return { payload: structuredClone(payload), revision };
    },
    async add(item) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new TypeError("INVALID_FAVORITE_ITEM");
      const originalUrl = String(item.original_url || item.url || item.canonical_url || "");
      const canonicalUrl = canonicalizeUrl(item.canonical_url || originalUrl);
      const originalCanonicalUrl = canonicalizeUrl(originalUrl);
      let resultItem;
      let duplicate = false;
      const committed = await mutate(current => {
        const existingIndex = current.items.findIndex(entry => {
          try { return canonicalizeUrl(entry.canonical_url || entry.original_url || entry.url) === canonicalUrl; }
          catch { return false; }
        });
        const previous = existingIndex >= 0 ? current.items[existingIndex] : null;
        const now = new Date().toISOString();
        resultItem = {
          ...item,
          id: previous?.id || String(item.id || crypto.randomUUID()),
          original_url: originalCanonicalUrl,
          canonical_url: canonicalUrl,
          title: String(item.title || new URL(originalCanonicalUrl).hostname).slice(0, 500),
          saved_at: previous?.saved_at || item.saved_at || now,
          updated_at: now
        };
        duplicate = existingIndex >= 0;
        const items = current.items.slice();
        if (existingIndex >= 0) items[existingIndex] = resultItem;
        else items.push(resultItem);
        return { ...current, items };
      });
      return { item: resultItem, duplicate, revision: committed.revision };
    },
    async update(idOrUrl, changes) {
      const target = String(idOrUrl || "");
      if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw new TypeError("INVALID_FAVORITE_PATCH");
      let canonicalTarget = null;
      try { canonicalTarget = canonicalizeUrl(target); } catch { /* target is an item ID */ }
      let updatedItem = null;
      const committed = await mutate(current => {
        const index = current.items.findIndex(item => {
          if (String(item.id) === target) return true;
          if (!canonicalTarget) return false;
          try { return canonicalizeUrl(item.canonical_url || item.original_url || item.url) === canonicalTarget; }
          catch { return false; }
        });
        if (index < 0) return current;
        const previous = current.items[index];
        const merged = { ...previous, ...changes, id: previous.id, saved_at: previous.saved_at || changes.saved_at || new Date().toISOString(), updated_at: new Date().toISOString() };
        const nextOriginal = changes.original_url || changes.url || merged.original_url || merged.canonical_url;
        const nextCanonical = changes.canonical_url || nextOriginal;
        merged.original_url = canonicalizeUrl(String(nextOriginal));
        merged.canonical_url = canonicalizeUrl(String(nextCanonical));
        merged.title = String(merged.title || new URL(merged.original_url).hostname).slice(0, 500);
        updatedItem = merged;
        const items = current.items.slice();
        items[index] = merged;
        return { ...current, items };
      });
      return { updated: !!updatedItem, item: updatedItem, revision: committed.revision };
    },
    async importBatch(entries) {
      if (!Array.isArray(entries)) throw new TypeError("INVALID_IMPORT_BATCH");
      if (entries.length > 1000) throw new RangeError("IMPORT_BATCH_TOO_LARGE");
      let imported = 0, duplicates = 0, rejected = 0;
      const committed = await mutate(current => {
        const items = current.items.slice();
        const seen = new Set();
        const existingUrls = new Set();
        for (const existing of items) {
          try { existingUrls.add(canonicalizeUrl(existing.canonical_url || existing.original_url || existing.url)); }
          catch { /* preserve malformed legacy entries but do not match them */ }
        }
        for (const entry of entries) {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) { rejected++; continue; }
          try {
            const originalUrl = canonicalizeUrl(String(entry.original_url || entry.url || entry.canonical_url || ""));
            const canonicalUrl = canonicalizeUrl(String(entry.canonical_url || originalUrl));
            if (seen.has(canonicalUrl) || existingUrls.has(canonicalUrl)) { duplicates++; continue; }
            seen.add(canonicalUrl);
            const now = new Date().toISOString();
            items.push({
              ...entry,
              id: String(entry.id || crypto.randomUUID()),
              original_url: originalUrl,
              canonical_url: canonicalUrl,
              title: String(entry.title || new URL(originalUrl).hostname).slice(0, 500),
              saved_at: entry.saved_at || entry.created_at || now,
              updated_at: now
            });
            imported++;
          } catch { rejected++; }
        }
        return imported ? { ...current, items } : current;
      });
      return { imported, duplicates, rejected, revision: committed.revision };
    },
    async remove(idOrUrl) {
      const target = String(idOrUrl || "");
      let canonical = null;
      try { canonical = canonicalizeUrl(target); } catch { /* treat as item id */ }
      let removed = false;
      const committed = await mutate(current => {
        const items = current.items.filter(item => {
          if (item.id === target) return false;
          if (!canonical) return true;
          try { return canonicalizeUrl(item.canonical_url || item.original_url || item.url) !== canonical; }
          catch { return true; }
        });
        removed = items.length !== current.items.length;
        return removed ? { ...current, items } : current;
      });
      return { removed, revision: committed.revision };
    },
    async updateCollections(collections) {
      if (!Array.isArray(collections)) throw new TypeError("INVALID_COLLECTIONS");
      const committed = await mutate(current => ({ ...current, collections: structuredClone(collections) }));
      return { updated: committed.updated, revision: committed.revision };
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
