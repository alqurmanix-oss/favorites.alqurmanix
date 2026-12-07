/**
 * AQX Guest Vault -> authenticated AQX Favorites migration helper.
 * Client-side only: decrypt the Guest Vault before calling this module.
 * Never pass a recovery phrase or vault access key to this helper.
 */
(function (root) {
  "use strict";
  const MAX_BATCH = 100;
  const API_SUFFIX = "/functions/v1/aqx-favorites-api";
  function normalizeBase(value) {
    const u = new URL(value);
    if (u.protocol !== "https:" && u.hostname !== "localhost") throw new TypeError("HTTPS_REQUIRED");
    return u.origin;
  }
  function cleanUrl(value) {
    if (typeof value !== "string" || value.length > 2048) return null;
    try {
      const u = new URL(value);
      if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) return null;
      return u.href;
    } catch (_) { return null; }
  }
  function canonicalKey(item) {
    const raw = cleanUrl(item.canonical_url || item.original_url || item.url);
    if (!raw) return null;
    const u = new URL(raw);
    u.hash = "";
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
    return u.href;
  }
  function normalizeItem(raw, collectionMap) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const original = cleanUrl(raw.original_url || raw.url || raw.canonical_url);
    const canonicalRaw = cleanUrl(raw.canonical_url || raw.original_url || raw.url);
    if (!original || !canonicalRaw) return null;
    const canonical = canonicalKey({ canonical_url: canonicalRaw });
    if (!canonical) return null;
    const oldCollection = raw.collection_id == null ? null : String(raw.collection_id);
    const collectionId = oldCollection ? (collectionMap.get(oldCollection) || null) : null;
    const metadata = raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata) ? { ...raw.metadata } : {};
    if (oldCollection) metadata.aqx_guest_collection_id = oldCollection;
    return {
      canonical_url: canonical, original_url: original,
      title: String(raw.title || new URL(original).hostname).slice(0, 500),
      description: String(raw.description || "").slice(0, 4000),
      image_url: raw.image_url ? cleanUrl(raw.image_url) : null,
      content_type: String(raw.content_type || "page").slice(0, 50),
      source_type: ["aqx_platform", "blogger", "github", "external_website", "other"].includes(raw.source_type) ? raw.source_type : "other",
      source_name: String(raw.source_name || "").slice(0, 120),
      source_platform: String(raw.source_platform || "").slice(0, 80),
      source_language: String(raw.source_language || "").slice(0, 16),
      tags: Array.isArray(raw.tags) ? raw.tags.slice(0, 30).map(v => String(v).slice(0, 40)) : [],
      metadata, collection_id: collectionId
    };
  }
  async function migrateGuestPayload(options) {
    const { payload, accessToken, publishableKey, supabaseUrl, fetchImpl } = options || {};
    if (!payload || typeof payload !== "object") throw new TypeError("GUEST_PAYLOAD_REQUIRED");
    if (typeof accessToken !== "string" || !accessToken.trim()) throw new TypeError("AQX_SESSION_REQUIRED");
    if (typeof publishableKey !== "string" || !publishableKey.trim()) throw new TypeError("PUBLISHABLE_KEY_REQUIRED");
    const base = normalizeBase(supabaseUrl);
    const fetcher = fetchImpl || root.fetch;
    if (typeof fetcher !== "function") throw new Error("FETCH_UNAVAILABLE");
    const endpoint = base + API_SUFFIX;
    async function api(path, method, body) {
      const response = await fetcher(endpoint + path, {
        method,
        headers: { apikey: publishableKey, authorization: "Bearer " + accessToken, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      let result;
      try { result = await response.json(); } catch (_) { result = {}; }
      if (!response.ok) {
        const error = new Error(result.error || "AQX_FAVORITES_API_ERROR");
        error.status = response.status; error.response = result; throw error;
      }
      return result;
    }
    const guestCollections = Array.isArray(payload.collections) ? payload.collections : [];
    const guestItems = Array.isArray(payload.favorites) ? payload.favorites : (Array.isArray(payload.items) ? payload.items : []);
    const collectionMap = new Map();
    let collectionsCreated = 0;
    const existingResult = await api("/collections", "GET");
    const existing = Array.isArray(existingResult.collections) ? existingResult.collections : [];
    const byName = new Map(existing.map(c => [String(c.name || "").trim().toLocaleLowerCase(), c.id]));
    const existingKeys = new Set();
    let offset = 0, accountTotal = 0;
    do {
      const page = await api("/entries?limit=100&offset=" + offset, "GET");
      const rows = Array.isArray(page.items) ? page.items : [];
      for (const row of rows) { const key = canonicalKey(row); if (key) existingKeys.add(key); }
      accountTotal = Number(page.total || 0);
      offset += rows.length;
      if (!rows.length) break;
    } while (offset < accountTotal);
    for (const c of guestCollections) {
      if (!c || c.id == null || typeof c.name !== "string" || !c.name.trim()) continue;
      const oldId = String(c.id), name = c.name.trim().slice(0, 120);
      let newId = byName.get(name.toLocaleLowerCase());
      if (!newId) {
        const created = await api("/collections", "POST", {
          name, description: String(c.description || "Imported from AQX Guest Vault").slice(0, 1000), visibility: "private"
        });
        newId = created.collection && created.collection.id;
        if (!newId) throw new Error("COLLECTION_CREATE_RESPONSE_INVALID");
        byName.set(name.toLocaleLowerCase(), newId); collectionsCreated++;
      }
      collectionMap.set(oldId, newId);
    }
    const unique = new Map();
    let invalidItems = 0, duplicatesAlreadyInAccount = 0;
    for (const raw of guestItems) {
      const item = normalizeItem(raw, collectionMap), key = item && canonicalKey(item);
      if (!item || !key) { invalidItems++; continue; }
      if (existingKeys.has(key)) { duplicatesAlreadyInAccount++; continue; }
      if (!unique.has(key)) unique.set(key, item);
    }
    const groups = new Map();
    for (const item of unique.values()) {
      const key = item.collection_id || "__none__";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    let batchesSent = 0, itemsSubmitted = 0;
    for (const [key, items] of groups) {
      for (let i = 0; i < items.length; i += MAX_BATCH) {
        const body = { items: items.slice(i, i + MAX_BATCH) };
        if (key !== "__none__") body.collection_id = key;
        const result = await api("/entries", "POST", body);
        batchesSent++; itemsSubmitted += Number(result.saved || 0);
      }
    }
    return {
      success: true, guestItemsRead: guestItems.length, uniqueValidItems: unique.size,
      duplicatesAlreadyInAccount, accountFavoritesChecked: existingKeys.size,
      invalidItemsSkipped: invalidItems, collectionsCreated, batchesSent, itemsSubmitted,
      guestVaultDeleted: false,
      note: "Guest Vault remains intact. Delete it only after the user verifies the migrated favorites."
    };
  }
  root.AQXGuestMigration = Object.freeze({ migrateGuestPayload });
  if (typeof module !== "undefined" && module.exports) module.exports = root.AQXGuestMigration;
})(typeof globalThis !== "undefined" ? globalThis : this);
