const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("../guest-vault-bip39/node_modules/playwright");

const root = path.resolve(__dirname, "../..");
const mime = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json" };
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
  const target = path.resolve(root, "." + pathname);
  if (!target.startsWith(root + path.sep) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    res.writeHead(404); res.end("not found"); return;
  }
  res.writeHead(200, { "Content-Type": mime[path.extname(target)] || "application/octet-stream", "Cache-Control": "no-store" });
  fs.createReadStream(target).pipe(res);
});

(async () => {
  await new Promise(resolve => server.listen(4173, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:4173/integrations/trusted-device/browser-test.html");
    await page.waitForFunction(() => window.__aqxReady === true);
    const result = await page.evaluate(async () => {
      const vaultId = "123e4567-e89b-42d3-a456-426614174000";
      const phrase = [...Array(23).fill("abandon"), "art"].join(" ");
      const bip39 = window.AQXBip39;
      const helper = window.AQXTrustedDevice;
      const saved = await helper.saveTrustedDevice({ vaultId, recoveryPhrase: phrase, bip39, label: "Browser test" });
      if (!saved.saved) throw new Error("SAVE_FAILED");

      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("aqx-guest-trusted-device-v1", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const [device, keyRecord] = await Promise.all([
        new Promise((resolve, reject) => {
          const request = db.transaction("devices", "readonly").objectStore("devices").get(vaultId);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        }),
        new Promise((resolve, reject) => {
          const request = db.transaction("device-keys", "readonly").objectStore("device-keys").get(vaultId);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        })
      ]);
      db.close();
      if (!device || !keyRecord || keyRecord.key.extractable !== false) throw new Error("NON_EXTRACTABLE_KEY_NOT_PERSISTED");
      if (JSON.stringify(device).includes(phrase)) throw new Error("PHRASE_LEAKED_TO_DEVICE_RECORD");

      let restoredPhrase = null;
      const restored = await helper.restoreTrustedDevice({
        vaultId, bip39,
        vault: { restoreVault: async (id, recoveryPhrase) => {
          if (id !== vaultId) throw new Error("WRONG_VAULT_ID");
          restoredPhrase = recoveryPhrase;
          return { restored: true, payload: { marker: "browser-round-trip" } };
        } }
      });
      if (!restored.restored || restoredPhrase !== phrase) throw new Error("RESTORE_ROUND_TRIP_FAILED");

      const listed = await helper.listTrustedDevices();
      if (listed.length !== 1 || listed[0].label !== "Browser test") throw new Error("DEVICE_LIST_FAILED");
      if (JSON.stringify(listed).includes(phrase)) throw new Error("PHRASE_LEAKED_TO_LIST");

      await helper.revokeTrustedDevice({ vaultId });
      const afterRevoke = await helper.listTrustedDevices();
      if (afterRevoke.length !== 0) throw new Error("REVOKE_FAILED");
      return { saved: true, nonExtractableCryptoKey: true, restoreRoundTrip: true, listMetadataOnly: true, revoke: true };
    });
    console.log("PASS: real Chromium IndexedDB CryptoKey persistence, trusted restore, metadata listing, and local revoke");
    console.log(JSON.stringify(result));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
