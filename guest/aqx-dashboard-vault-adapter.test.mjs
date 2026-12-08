import test from "node:test";
import assert from "node:assert/strict";
import { createAqxDashboardVaultAdapter } from "./aqx-dashboard-vault-adapter.js";

function fakeFavorites() {
  let importedItems = [];
  let payload = {
    format: "aqx-guest-favorites", schema_version: 1,
    items: [{
      id: "item-1", original_url: "https://example.com/a", canonical_url: "https://example.com/a",
      title: "Example", note: "Keep this note", collection_id: "c1", tags: ["work"],
      saved_at: "2026-01-01T00:00:00.000Z", read: false, archived: false
    }],
    collections: [{ id: "c1", name: "Work", icon: "▦", created: "2026-01-01" }],
    metadata: {}
  };
  return {
    async snapshot() { return { payload: structuredClone(payload), revision: 1 }; },
    async list() { return structuredClone(payload.items); },
    async add(item) { payload.items.push({ ...item, id: "item-2" }); return { item: payload.items.at(-1), duplicate: false, revision: 2 }; },
    async update(id, patch) {
      const index = payload.items.findIndex(x => x.id === id);
      if (index < 0) return { updated: false, item: null, revision: 1 };
      payload.items[index] = { ...payload.items[index], ...patch };
      return { updated: true, item: structuredClone(payload.items[index]), revision: 2 };
    },
    async importBatch(items) { importedItems = structuredClone(items); return { imported: items.length, duplicates: 0, rejected: 0, revision: 2 }; },
    async remove(id) { return { removed: id === "item-1", revision: 2 }; },
    async updateCollections(collections) { payload.collections = collections; return { updated: true, revision: 2 }; },
    read() { return structuredClone(payload); },
    importedItems() { return structuredClone(importedItems); }
  };
}

test("loads encrypted payload into existing dashboard view-model shape", async () => {
  const adapter = createAqxDashboardVaultAdapter({ favorites: fakeFavorites() });
  const result = await adapter.load();
  assert.equal(result.items[0].url, "https://example.com/a");
  assert.equal(result.items[0].description, "Keep this note");
  assert.equal(result.items[0].collection, "c1");
  assert.equal(result.collections[0].name, "Work");
});

test("partial dashboard update preserves untouched metadata", async () => {
  const favorites = fakeFavorites();
  const adapter = createAqxDashboardVaultAdapter({ favorites });
  const result = await adapter.update("item-1", { archived: true });
  assert.equal(result.updated, true);
  assert.equal(result.item.archived, true);
  assert.equal(result.item.description, "Keep this note");
  assert.deepEqual(result.item.tags, ["work"]);
  assert.equal(result.item.collection, "c1");
});

test("maps dashboard adds and imports into vault-compatible records", async () => {
  const favorites = fakeFavorites();
  const adapter = createAqxDashboardVaultAdapter({ favorites });
  const added = await adapter.add({ url: "https://new.example", title: "New", description: "Note", collection: "c1", tags: ["read"] });
  assert.equal(added.item.description, "Note");
  assert.equal(added.item.collection, "c1");
  const imported = await adapter.importBatch([{ url: "https://import.example", title: "Imported", description: "From browser" }]);
  assert.equal(imported.imported, 1);
});

test("archive and restore round-trip without leaving a stale archived_at flag", async () => {
  const favorites = fakeFavorites();
  const adapter = createAqxDashboardVaultAdapter({ favorites });
  const archived = await adapter.archive("item-1", true);
  assert.equal(archived.item.archived, true);
  const restored = await adapter.archive("item-1", false);
  assert.equal(restored.item.archived, false);
  assert.equal(restored.item.description, "Keep this note");
  assert.deepEqual(restored.item.tags, ["work"]);
});


test("batch import preserves original URL, note, collection, tags and source metadata", async () => {
  const favorites = fakeFavorites();
  const adapter = createAqxDashboardVaultAdapter({ favorites });
  const result = await adapter.importBatch([{
    url: "https://import.example/article",
    original_url: "https://source.example/article?ref=aqx",
    title: "Imported article",
    description: "Imported note",
    collection: "c1",
    tags: ["research", "later"],
    source_platform: "blogger",
    source_language: "ar"
  }]);
  assert.equal(result.imported, 1);
  const [saved] = favorites.importedItems();
  assert.equal(saved.original_url, "https://source.example/article?ref=aqx");
  assert.equal(saved.canonical_url, "https://import.example/article");
  assert.equal(saved.note, "Imported note");
  assert.equal(saved.collection_id, "c1");
  assert.deepEqual(saved.tags, ["research", "later"]);
  assert.equal(saved.source_platform, "blogger");
  assert.equal(saved.source_language, "ar");
});

test("remove and collection updates are forwarded without legacy session behavior", async () => {
  const favorites = fakeFavorites();
  const adapter = createAqxDashboardVaultAdapter({ favorites });
  const removed = await adapter.remove("item-1");
  assert.equal(removed.removed, true);
  const collections = [{ id: "c2", name: "Reading", icon: "▦", created: "2026-12-08" }];
  const result = await adapter.updateCollections(collections);
  assert.equal(result.updated, true);
  assert.deepEqual(favorites.read().collections, collections);
});
