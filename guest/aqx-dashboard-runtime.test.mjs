import test from "node:test";
import assert from "node:assert/strict";
import { createAqxDashboardRuntime } from "./aqx-dashboard-runtime.js";

function makeFavorites() {
  let payload = {
    format: "aqx-guest-favorites", schema_version: 1,
    items: [{ id: "fav-1", original_url: "https://example.com", canonical_url: "https://example.com",
      title: "Example", note: "saved note", tags: ["one"], collection_id: "c1",
      saved_at: "2026-12-08T00:00:00.000Z", read: false, archived: false }],
    collections: [{ id: "c1", name: "Work", icon: "▦", created: "2026-12-08" }],
    metadata: {}
  };
  let imports = 0;
  return {
    async list() { return structuredClone(payload.items); },
    async snapshot() { return { payload: structuredClone(payload), revision: 1 }; },
    async add(item) {
      const saved = { ...item, id: "fav-2" };
      payload.items.push(saved);
      return { item: structuredClone(saved), duplicate: false, revision: 2 };
    },
    async update(id, patch) {
      const index = payload.items.findIndex(item => item.id === id);
      if (index < 0) return { updated: false, item: null, revision: 1 };
      payload.items[index] = { ...payload.items[index], ...patch };
      return { updated: true, item: structuredClone(payload.items[index]), revision: 2 };
    },
    async archive(id, archived) {
      const item = payload.items.find(entry => entry.id === id);
      if (item) item.archived = archived;
      return { updated: Boolean(item), item: item ? structuredClone(item) : null, revision: 2 };
    },
    async remove(id) {
      const before = payload.items.length;
      payload.items = payload.items.filter(item => item.id !== id);
      return { removed: before !== payload.items.length, revision: 2 };
    },
    async importBatch(entries) {
      imports++;
      for (const entry of entries) payload.items.push({ ...entry, id: "imported-" + payload.items.length });
      return { imported: entries.length, duplicates: 0, rejected: 0, revision: 2 };
    },
    async updateCollections(collections) {
      payload.collections = structuredClone(collections);
      return { updated: true, revision: 2 };
    },
    get imports() { return imports; }
  };
}

function makeVaultApp(favorites, vaultId = "11111111-1111-4111-8111-111111111111") {
  const revoked = [];
  return {
    currentVaultId: () => vaultId,
    withRememberedVault: async (id, operation) => operation({ vaultId: id, favorites }),
    listRememberedDevices: async () => [{ vaultId, label: "This device" }],
    revokeRememberedDevice: async id => { revoked.push(id); return { revoked: true, vaultId: id }; },
    revoked
  };
}

test("runtime starts from remembered vault and never imports the supplied local snapshot", async () => {
  const favorites = makeFavorites();
  const vaultApp = makeVaultApp(favorites);
  let published = null;
  const runtime = createAqxDashboardRuntime({
    vaultApp,
    initialSnapshot: { items: [{ id: "local-only", url: "https://local.example", read: true }], collections: [] },
    onSnapshot: snapshot => { published = snapshot; }
  });
  const result = await runtime.start();
  assert.equal(result.status, "ready");
  assert.equal(runtime.ready, true);
  assert.equal(runtime.vaultId, vaultApp.currentVaultId());
  assert.equal(favorites.imports, 0);
  assert.equal(published.items.some(item => item.id === "local-only"), false);
  assert.equal(published.items[0].description, "saved note");
});

test("runtime routes dashboard mutations through the vault and publishes snapshots", async () => {
  const runtime = createAqxDashboardRuntime({ vaultApp: makeVaultApp(makeFavorites()) });
  await runtime.start();
  const added = await runtime.add({ title: "Second", url: "https://second.example", description: "note", tags: ["x"] });
  assert.equal(added.item.title, "Second");
  const updated = await runtime.update("fav-1", { description: "changed" });
  assert.equal(updated.snapshot.items[0].description, "changed");
  const archived = await runtime.archive("fav-1", true);
  assert.equal(archived.snapshot.items[0].archived, true);
  const imported = await runtime.importBatch([{ title: "Imported", url: "https://import.example" }]);
  assert.equal(imported.imported, 1);
  const collections = await runtime.updateCollections([{ id: "c2", name: "New" }]);
  assert.equal(collections.snapshot.collections[0].name, "New");
  const removed = await runtime.remove("fav-1");
  assert.equal(removed.removed, true);
});

test("missing remembered vault requests recovery without opening a guest session", async () => {
  let recovery = null;
  let opened = 0;
  const runtime = createAqxDashboardRuntime({
    vaultApp: {
      currentVaultId: () => "",
      withRememberedVault: async () => { opened++; }
    },
    onNeedsRecovery: result => { recovery = result; }
  });
  const result = await runtime.start();
  assert.equal(result.status, "recovery-required");
  assert.equal(recovery.reason, "VAULT_NOT_LINKED");
  assert.equal(opened, 0);
  assert.equal(runtime.ready, false);
});

test("revoking the active remembered device closes the dashboard runtime", async () => {
  const vaultId = "11111111-1111-4111-8111-111111111111";
  const vaultApp = makeVaultApp(makeFavorites(), vaultId);
  const runtime = createAqxDashboardRuntime({ vaultApp });
  await runtime.start();
  const result = await runtime.revokeRememberedDevice();
  assert.equal(result.revoked, true);
  assert.equal(runtime.ready, false);
  assert.deepEqual(vaultApp.revoked, [vaultId]);
  await assert.rejects(() => runtime.load(), /GUEST_VAULT_NOT_READY/);
});

test("local read-state can survive a vault refresh without importing local items", async () => {
  const runtime = createAqxDashboardRuntime({
    vaultApp: makeVaultApp(makeFavorites()),
    initialSnapshot: { items: [{ url: "https://example.com", read: true }], collections: [] }
  });
  await runtime.start();
  assert.equal(runtime.snapshot.items[0].read, true);
  assert.equal(runtime.snapshot.items.length, 1);
});
