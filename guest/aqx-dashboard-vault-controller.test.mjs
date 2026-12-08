import test from "node:test";
import assert from "node:assert/strict";
import { createAqxDashboardVaultController } from "./aqx-dashboard-vault-controller.js";

function fakeFavorites() {
  let payload = {
    format: "aqx-guest-favorites", schema_version: 1,
    items: [{ id: "i1", original_url: "https://example.com", canonical_url: "https://example.com",
      title: "Example", note: "Preserve me", collection_id: "c1", tags: ["work"],
      saved_at: "2026-12-08T00:00:00.000Z", read: false, archived: false }],
    collections: [{ id: "c1", name: "Work", icon: "▦", created: "2026-12-08" }],
    metadata: {}
  };
  let importCalls = 0;
  return {
    async snapshot() { return { payload: structuredClone(payload), revision: 1 }; },
    async list() { return structuredClone(payload.items); },
    async add(item) { const saved = { ...item, id: "i2" }; payload.items.push(saved); return { item: saved, duplicate: false }; },
    async update(id, patch) {
      const index = payload.items.findIndex(item => item.id === id);
      if (index < 0) return { updated: false, item: null };
      payload.items[index] = { ...payload.items[index], ...patch };
      return { updated: true, item: structuredClone(payload.items[index]) };
    },
    async archive(id, archived) { return this.update(id, { archived }); },
    async remove(id) { const before = payload.items.length; payload.items = payload.items.filter(item => item.id !== id); return { removed: before !== payload.items.length }; },
    async importBatch(items) { importCalls++; return { imported: items.length, duplicates: 0, rejected: 0 }; },
    async updateCollections(collections) { payload.collections = structuredClone(collections); return { updated: true }; },
    get importCalls() { return importCalls; }
  };
}

test("missing remembered vault asks for recovery without creating a guest session", async () => {
  let recovery = null, withVaultCalls = 0;
  const controller = createAqxDashboardVaultController({
    vaultApp: { currentVaultId: () => "", withRememberedVault: async () => { withVaultCalls++; } },
    onNeedsRecovery: value => { recovery = value; }
  });
  const result = await controller.start();
  assert.equal(result.status, "recovery-required");
  assert.equal(recovery.reason, "VAULT_NOT_LINKED");
  assert.equal(withVaultCalls, 0);
  assert.equal(controller.ready, false);
});

test("startup loads the remembered vault without auto-importing local cache", async () => {
  const favorites = fakeFavorites();
  let ready = null;
  const controller = createAqxDashboardVaultController({
    vaultApp: {
      currentVaultId: () => "vault-1",
      withRememberedVault: async (id, run) => run({ vaultId: id, favorites })
    },
    onReady: snapshot => { ready = snapshot; }
  });
  const result = await controller.start();
  assert.equal(result.status, "ready");
  assert.equal(ready.items[0].description, "Preserve me");
  assert.equal(controller.ready, true);
  assert.equal(controller.vaultId, "vault-1");
  assert.equal(favorites.importCalls, 0);
});

test("dashboard mutations publish updated snapshots and preserve untouched metadata", async () => {
  const favorites = fakeFavorites();
  let changed = null;
  const controller = createAqxDashboardVaultController({
    vaultApp: {
      currentVaultId: () => "vault-1",
      withRememberedVault: async (id, run) => run({ vaultId: id, favorites })
    },
    onChange: snapshot => { changed = snapshot; }
  });
  await controller.start();
  const result = await controller.archive("i1", true);
  assert.equal(result.snapshot.items[0].archived, true);
  assert.equal(changed.items[0].description, "Preserve me");
  assert.deepEqual(changed.items[0].tags, ["work"]);
  assert.equal(changed.items[0].collection, "c1");
});

test("expired remembered device requests recovery and never falls back to legacy routes", async () => {
  let recovery = null;
  const controller = createAqxDashboardVaultController({
    vaultApp: {
      currentVaultId: () => "vault-1",
      withRememberedVault: async () => { throw new Error("TRUSTED_DEVICE_EXPIRED"); }
    },
    onNeedsRecovery: value => { recovery = value; }
  });
  const result = await controller.start();
  assert.equal(result.status, "recovery-required");
  assert.equal(recovery.reason, "TRUSTED_DEVICE_EXPIRED");
  assert.equal(controller.ready, false);
});
