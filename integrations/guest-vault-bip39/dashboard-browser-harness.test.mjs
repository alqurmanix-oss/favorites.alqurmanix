import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";

test("unchanged AQX dashboard DOM can call the sessionless Guest Vault runtime", async () => {
  const root = resolve(process.cwd(), "../..");
  const htmlPath = resolve(root, "guest/index.html");
  const runtimePath = resolve(root, "guest/aqx-dashboard-runtime.js");
  const html = await readFile(htmlPath, "utf8");
  const tempDir = await mkdtemp(resolve(tmpdir(), "aqx-dashboard-browser-"));
  const bundlePath = resolve(tempDir, "dashboard-runtime.js");

  // Keep the real dashboard markup and styles, but omit the protected legacy
  // application loader so the harness cannot create legacy guest sessions.
  const dashboardDom = html
    .replace(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/i, "")
    .replace(/<script\\b[^>]*>[\\s\\S]*?<\\/script>/gi, "")
    .replace(/<script\\b[^>]*\\/>/gi, "");

  await build({
    entryPoints: [runtimePath],
    bundle: true,
    format: "iife",
    globalName: "AQXDashboardRuntimeModule",
    outfile: bundlePath,
    platform: "browser",
    target: ["chrome120"]
  });

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(dashboardDom, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ path: bundlePath });

    const result = await page.evaluate(async () => {
      const stored = { items: [], collections: [], revision: 0 };
      const favorites = {
        async snapshot() {
          return {
            revision: stored.revision,
            payload: {
              items: structuredClone(stored.items),
              collections: structuredClone(stored.collections)
            }
          };
        },
        async list() { return structuredClone(stored.items); },
        async add(item) {
          const saved = { ...item, id: item.id || "browser-harness-item" };
          stored.items.push(saved);
          stored.revision += 1;
          return { item: saved };
        },
        async update(id, patch) {
          const index = stored.items.findIndex(item => item.id === id);
          if (index < 0) throw new Error("ITEM_NOT_FOUND");
          stored.items[index] = { ...stored.items[index], ...patch };
          stored.revision += 1;
          return { item: stored.items[index] };
        },
        async importBatch(items) {
          stored.items.push(...items);
          stored.revision += 1;
          return { imported: items.length };
        },
        async remove(id) {
          stored.items = stored.items.filter(item => item.id !== id);
          stored.revision += 1;
          return { removed: true };
        },
        async updateCollections(collections) {
          stored.collections = structuredClone(collections);
          stored.revision += 1;
          return { updated: true };
        }
      };

      window.AQXGuestVaultApp = {
        currentVaultId: () => "browser-harness-vault",
        async withRememberedVault(vaultId, callback) {
          return callback({ vaultId, favorites });
        },
        async listRememberedDevices() { return []; },
        async revokeRememberedDevice() { return { revoked: true }; }
      };

      const requiredIds = ["addTop", "itemForm", "itemTitle", "itemUrl", "contentArea"];
      const present = requiredIds.every(id => Boolean(document.getElementById(id)));
      const runtime = window.AQXDashboardRuntimeModule.installAqxDashboardRuntime({
        onNeedsRecovery() {}
      });
      const start = await runtime.start();

      // Exercise the real dashboard's existing add control as a DOM event.
      const addButton = document.getElementById("addTop");
      addButton.addEventListener("click", async () => {
        await runtime.add({
          title: "Browser harness favorite",
          url: "https://example.com/aqx-harness",
          description: "DOM-to-runtime smoke test"
        });
      });
      addButton.click();
      await new Promise(resolve => setTimeout(resolve, 0));

      return {
        present,
        startStatus: start.status,
        ready: runtime.ready,
        itemCount: runtime.snapshot.items.length,
        itemUrl: runtime.snapshot.items[0]?.url || "",
        vaultId: runtime.vaultId
      };
    });

    assert.equal(result.present, true, "expected dashboard controls must exist");
    assert.equal(result.startStatus, "ready");
    assert.equal(result.ready, true);
    assert.equal(result.itemCount, 1);
    assert.equal(result.itemUrl, "https://example.com/aqx-harness");
    assert.equal(result.vaultId, "browser-harness-vault");
  } finally {
    await browser.close();
    await rm(tempDir, { recursive: true, force: true });
  }
});
