/**
 * AQX Favorites dashboard ↔ encrypted Guest Vault adapter.
 * Keeps the existing dashboard view-model shape while persisting the
 * canonical encrypted Guest Vault payload through createGuestFavorites().
 */
function asDashboardItem(item) {
  const savedAt = item.saved_at || item.created_at || new Date().toISOString();
  const url = item.canonical_url || item.original_url || item.url || "";
  return {
    id: String(item.id || ""),
    title: String(item.title || url),
    url,
    description: String(item.note || item.description || ""),
    collection: String(item.collection_id || item.collection || ""),
    tags: Array.isArray(item.tags) ? item.tags.slice() : [],
    date: String(savedAt).slice(0, 10),
    created: Date.parse(savedAt) || Date.now(),
    read: Boolean(item.read),
    archived: Boolean(item.archived || item.archived_at || item.deleted_at),
    saved_at: savedAt
  };
}

function asVaultItem(item) {
  const url = String(item.url || item.canonical_url || item.original_url || "");
  return {
    ...item,
    original_url: String(item.original_url || url),
    canonical_url: String(item.canonical_url || url),
    title: String(item.title || url),
    note: String(item.description || item.note || ""),
    collection_id: String(item.collection || item.collection_id || ""),
    tags: Array.isArray(item.tags) ? item.tags.slice(0, 50) : [],
    saved_at: item.saved_at || item.created_at || new Date(item.created || Date.now()).toISOString(),
    read: Boolean(item.read),
    archived: Boolean(item.archived || item.archived_at || item.deleted_at)
  };
}

export function createAqxDashboardVaultAdapter(options) {
  const favorites = options?.favorites;
  if (!favorites || typeof favorites.list !== "function" || typeof favorites.add !== "function" ||
      typeof favorites.update !== "function" || typeof favorites.importBatch !== "function" ||
      typeof favorites.remove !== "function" || typeof favorites.updateCollections !== "function") {
    throw new TypeError("GUEST_FAVORITES_ADAPTER_REQUIRED");
  }

  return Object.freeze({
    async load() {
      const snapshot = await favorites.snapshot();
      return {
        items: snapshot.payload.items.map(asDashboardItem),
        collections: snapshot.payload.collections.map(collection => ({
          id: String(collection.id || ""),
          name: String(collection.name || ""),
          icon: String(collection.icon || "▦"),
          created: String(collection.created || collection.created_at || "").slice(0, 10)
        })),
        revision: snapshot.revision
      };
    },
    async add(dashboardItem) {
      const result = await favorites.add(asVaultItem(dashboardItem));
      return { ...result, item: asDashboardItem(result.item) };
    },
    async update(id, patch) {
      const result = await favorites.update(id, asVaultItem(patch));
      return { ...result, item: result.item ? asDashboardItem(result.item) : null };
    },
    async archive(id, archived = true) {
      return this.update(id, {
        archived: Boolean(archived),
        archived_at: archived ? new Date().toISOString() : null
      });
    },
    async remove(idOrUrl) {
      return favorites.remove(idOrUrl);
    },
    async importBatch(entries) {
      const result = await favorites.importBatch(entries.map(asVaultItem));
      return result;
    },
    async updateCollections(collections) {
      return favorites.updateCollections(collections);
    },
    get revision() { return favorites.revision; }
  });
}
