import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";

test("real AQX dashboard markup runs through sessionless Guest Vault runtime", async () => {
  const root = resolve(process.cwd(), "../..");
  const html = await readFile(resolve(root, "guest/index.html"), "utf8");
  const tempDir = await mkdtemp(resolve(tmpdir(), "aqx-dashboard-app-"));
  const bundlePath = resolve(tempDir, "dashboard-app.js");
  const dashboardDom = html
    .replace(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/i, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<script\b[^>]*\/>/gi, "");
  await build({
    entryPoints: [resolve(root, "guest/aqx-dashboard-app.js")],
    bundle: true, format: "iife", globalName: "AQXDashboardAppModule",
    outfile: bundlePath, platform: "browser", target: ["chrome120"]
  });

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(dashboardDom, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ path: bundlePath });
    const result = await page.evaluate(async () => {
      const stored = { items: [], collections: [], revision: 0 };
      const copy = value => structuredClone(value);
      const favorites = {
        async snapshot() { return { revision: stored.revision, payload: { items: copy(stored.items), collections: copy(stored.collections) } }; },
        async list() { return copy(stored.items); },
        async add(item) {
          const saved = { ...item, id: item.id || "browser-item-" + (stored.items.length + 1), saved_at: item.saved_at || new Date().toISOString() };
          stored.items.push(saved); stored.revision++; return { item: copy(saved) };
        },
        async update(id, patch) {
          const index = stored.items.findIndex(item => item.id === id);
          if (index < 0) throw new Error("ITEM_NOT_FOUND");
          stored.items[index] = { ...stored.items[index], ...patch, updated_at: new Date().toISOString() };
          stored.revision++; return { item: copy(stored.items[index]) };
        },
        async importBatch(items) { stored.items.push(...items.map(item => ({ ...item, id: "browser-import-" + Math.random().toString(16).slice(2) }))); stored.revision++; return { imported: items.length }; },
        async remove(id) { stored.items = stored.items.filter(item => item.id !== id); stored.revision++; return { removed: true }; },
        async updateCollections(collections) { stored.collections = copy(collections); stored.revision++; return { updated: true }; }
      };
      window.AQXGuestVaultApp = {
        currentVaultId: () => "browser-test-vault",
        async withRememberedVault(vaultId, callback) { return callback({ vaultId, favorites }); },
        async listRememberedDevices() { return []; },
        async revokeRememberedDevice() { return { revoked: true }; }
      };

      const app = window.AQXDashboardAppModule.mountAqxDashboard();
      window.prompt = () => "Test collection";
      for (let attempt = 0; attempt < 40 && !app.runtime.ready; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
      window.confirm = () => true;
      await new Promise(resolve => setTimeout(resolve, 0));
      document.getElementById("addTop").click();
      document.getElementById("itemTitle").value = "AQX dashboard test";
      document.getElementById("itemUrl").value = "https://example.com/dashboard";
      document.getElementById("itemDesc").value = "end-to-end dashboard";
      document.getElementById("itemTags").value = "test, aqx";
      document.getElementById("itemForm").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
      const first = app.snapshot.items[0];
      if (!first) throw new Error("ADD_FAILED runtimeReady=" + app.runtime.ready + " modal=" + document.getElementById("modalBackdrop").className + " toast=" + document.getElementById("toast")?.textContent + " items=" + JSON.stringify(app.snapshot.items));
      const addRendered = document.getElementById("contentArea").textContent.includes("AQX dashboard test");

      if (!document.querySelector('[data-action="edit"][data-id="' + first.id + '"]')) throw new Error('EDIT_BUTTON_MISSING');
      document.querySelector('[data-action="edit"][data-id="' + first.id + '"]').click();
      document.getElementById("itemTitle").value = "AQX edited test";
      document.getElementById("itemForm").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
      const edited = app.snapshot.items[0]?.title;

      const search = document.getElementById("aqxSearch");
      search.value = "does-not-match";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      const searchEmpty = document.getElementById("contentArea").textContent.includes("لا توجد نتائج مطابقة");
      document.getElementById("aqxSearch").value = "";
      document.getElementById("aqxSearch").dispatchEvent(new Event("input", { bubbles: true }));

      if (!document.querySelector('[data-action="archive"][data-id="' + first.id + '"]')) throw new Error('ARCHIVE_BUTTON_MISSING view=' + document.querySelector('#contentArea').textContent);
      document.querySelector('[data-action="archive"][data-id="' + first.id + '"]').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      const archived = app.snapshot.items[0]?.archived;
      if (!document.querySelector('[data-view="archived"]')) throw new Error('ARCHIVED_NAV_MISSING');
      document.querySelector('[data-view="archived"]').click();
      const archivedView = document.getElementById("contentArea").textContent.includes("AQX edited test");
      document.querySelector('[data-action="archive"][data-id="' + first.id + '"]').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      const restored = app.snapshot.items[0]?.archived === false;
      await app.runtime.archive(first.id, true);
      await new Promise(resolve => setTimeout(resolve, 0));
      document.querySelector('[data-view="archived"]').click();
      if (!document.querySelector('[data-action="permanent-delete"][data-id="' + first.id + '"]')) throw new Error('PERMANENT_DELETE_BUTTON_MISSING content=' + document.querySelector('#contentArea').innerHTML);
      document.querySelector('[data-action="permanent-delete"][data-id="' + first.id + '"]').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      const permanentDelete = app.snapshot.items.length === 0;

      document.querySelector('[data-view="collections"]').click();
      document.querySelector('[data-command="new-collection"]').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      const collectionCreated = app.snapshot.collections.length === 1;

      if (!document.querySelector('[data-view="settings"]')) throw new Error('SETTINGS_NAV_MISSING');
      document.querySelector('[data-view="settings"]').click();
      const settingsRendered = document.getElementById("contentArea").textContent.includes("استيراد وتصدير");
      if (!document.querySelector('[data-command="export-html"]')) throw new Error('EXPORT_BUTTON_MISSING');
      document.querySelector('[data-command="export-html"]').click();
      const transfer = new DataTransfer();
      transfer.items.add(new File(['<a href="https://import.example/path">Imported bookmark</a>'], "bookmarks.html", { type: "text/html" }));
      const importInput = document.getElementById("aqxImportFile");
      importInput.files = transfer.files;
      importInput.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 30));
      const imported = app.snapshot.items.some(item => item.url === "https://import.example/path");
      const collectionNav = document.querySelector('[data-view="collections"]');
      collectionNav.click();
      return {
        imported,
        collectionCreated,
        permanentDelete,
        ready: app.runtime.ready, addRendered, edited, searchEmpty, archived,
        archivedView, restored, settingsRendered, itemCount: app.snapshot.items.length,
        collectionNavPresent: true
      };
    });
    assert.equal(result.ready, true);
    assert.equal(result.addRendered, true);
    assert.equal(result.edited, "AQX edited test");
    assert.equal(result.searchEmpty, true);
    assert.equal(result.archived, true);
    assert.equal(result.archivedView, true);
    assert.equal(result.restored, true);
    assert.equal(result.settingsRendered, true);
    assert.equal(result.itemCount, 1); // the imported bookmark remains after the earlier item is permanently deleted
    assert.equal(result.permanentDelete, true);
    assert.equal(result.collectionCreated, true);
    assert.equal(result.imported, true);
    assert.equal(result.collectionNavPresent, true);
  } finally {
    await browser.close();
    await rm(tempDir, { recursive: true, force: true });
  }
});
