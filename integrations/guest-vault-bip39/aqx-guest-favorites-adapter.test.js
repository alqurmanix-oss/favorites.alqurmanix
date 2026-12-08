import test from "node:test";
import assert from "node:assert/strict";
import { createGuestFavorites, createNewGuestFavorites } from "./aqx-guest-favorites-adapter.js";

function mockVault(seed = { format: "aqx-guest-favorites", schema_version: 1, items: [], collections: [], metadata: {} }) {
  let payload = structuredClone(seed);
  let revision = 1;
  const calls = [];
  return {
    calls,
    async createVault(value) {
      payload = structuredClone(value);
      calls.push("create");
      return { vaultId: "123e4567-e89b-42d3-a456-426614174000", recoveryPhrase: "word ".repeat(23) + "word", revision, cryptoVersion: 1 };
    },
    async restoreVault(vaultId, phrase) {
      assert.equal(vaultId, "123e4567-e89b-42d3-a456-426614174000");
      assert.ok(phrase);
      calls.push("restore");
      return { vaultId, payload: structuredClone(payload), revision, cryptoVersion: 1 };
    },
    async updateVault(vaultId, phrase, next, expectedRevision) {
      assert.equal(expectedRevision, revision);
      payload = structuredClone(next);
      revision++;
      calls.push("update");
      return { updated: true, revision };
    },
    read() { return structuredClone(payload); }
  };
}

const vaultId = "123e4567-e89b-42d3-a456-426614174000";
const phrase = "abandon ".repeat(23) + "art";

test("creates encrypted-vault payload and adds a favorite", async () => {
  const vault = mockVault();
  const instance = await createNewGuestFavorites({ vault });
  assert.equal(instance.vaultId, vaultId);
  const result = await instance.add({ url: "https://example.com/page#section", title: "Example" });
  assert.equal(result.item.canonical_url, "https://example.com/page");
  assert.equal(result.duplicate, false);
  assert.equal((await instance.list()).length, 1);
  assert.deepEqual(vault.calls, ["create", "restore", "update"]);
});

test("deduplicates canonical URLs and preserves saved_at", async () => {
  const vault = mockVault();
  const favorites = createGuestFavorites({ vault, vaultId, recoveryPhrase: phrase });
  const first = await favorites.add({ url: "https://example.com/path/", title: "Old" });
  const second = await favorites.add({ url: "https://example.com/path#new", title: "Updated" });
  assert.equal(first.item.id, second.item.id);
  assert.equal(second.duplicate, true);
  assert.equal(second.item.saved_at, first.item.saved_at);
  assert.equal((await favorites.list()).length, 1);
  assert.equal((await favorites.list())[0].title, "Updated");
});

test("removes by id or canonical URL and keeps collections", async () => {
  const vault = mockVault();
  const favorites = createGuestFavorites({ vault, vaultId, recoveryPhrase: phrase });
  const added = await favorites.add({ url: "https://example.org/a", title: "A" });
  await favorites.updateCollections([{ id: "c1", name: "Read later" }]);
  assert.equal((await favorites.remove(added.item.id)).removed, true);
  const snap = await favorites.snapshot();
  assert.equal(snap.payload.items.length, 0);
  assert.equal(snap.payload.collections[0].id, "c1");
});

test("rejects unsupported payload schema and invalid URLs", async () => {
  const badVault = mockVault({ format: "legacy", schema_version: 1, items: [], collections: [] });
  const bad = createGuestFavorites({ vault: badVault, vaultId, recoveryPhrase: phrase });
  await assert.rejects(() => bad.list(), /GUEST_VAULT_SCHEMA_UNSUPPORTED/);
  const good = createGuestFavorites({ vault: mockVault(), vaultId, recoveryPhrase: phrase });
  await assert.rejects(() => good.add({ url: "javascript:alert(1)" }), /INVALID_FAVORITE_URL/);
});
