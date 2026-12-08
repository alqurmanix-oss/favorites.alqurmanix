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

      const sessionResult = await helper.withTrustedDevice({
        vaultId, bip39,
        run: async session => ({ sameVault: session.vaultId === vaultId, phraseMatches: session.recoveryPhrase === phrase })
      });
      if (!sessionResult.sameVault || !sessionResult.phraseMatches) throw new Error("TRUSTED_DEVICE_SESSION_CALLBACK_FAILED");

      const listed = await helper.listTrustedDevices();
      if (listed.length !== 1 || listed[0].label !== "Browser test") throw new Error("DEVICE_LIST_FAILED");
      if (JSON.stringify(listed).includes(phrase)) throw new Error("PHRASE_LEAKED_TO_LIST");

      await helper.revokeTrustedDevice({ vaultId });
      const afterRevoke = await helper.listTrustedDevices();
      if (afterRevoke.length !== 0) throw new Error("REVOKE_FAILED");

      // Exercise the real Guest Vault SDK and real BIP-39 implementation against
      // an in-memory API contract. This validates crypto and wire compatibility
      // without creating or changing a live Supabase vault.
      const stored = new Map();
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init = {}) => {
        const url = new URL(String(input));
        const headers = new Headers(init.headers || {});
        const body = init.body ? JSON.parse(init.body) : null;
        const id = decodeURIComponent(url.pathname.split("/").pop());
        if (url.pathname.endsWith("/vaults") && init.method === "POST") {
          stored.set(body.vault_id, {
            access_key: body.access_key,
            ciphertext: body.ciphertext,
            nonce: body.nonce,
            salt: body.salt,
            revision: 1,
            crypto_version: 1
          });
          return Response.json({ created: true, revision: 1 }, { status: 201 });
        }
        const record = stored.get(id);
        if (!record) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
        const presented = headers.get("x-vault-access");
        if (presented !== record.access_key) return Response.json({ error: "UNAUTHORIZED" }, { status: 401 });
        if (init.method === "GET") {
          const { ciphertext, nonce, salt, revision, crypto_version } = record;
          return Response.json({ ciphertext, nonce, salt, revision, crypto_version });
        }
        if (init.method === "PUT") {
          if (body.expected_revision !== record.revision) return Response.json({ error: "REVISION_CONFLICT" }, { status: 409 });
          Object.assign(record, { ciphertext: body.ciphertext, nonce: body.nonce, salt: body.salt, crypto_version: body.crypto_version, revision: record.revision + 1 });
          return Response.json({ updated: true, revision: record.revision });
        }
        return Response.json({ error: "METHOD_NOT_ALLOWED" }, { status: 405 });
      };
      let sdkRoundTrip;
      try {
        const sdk = window.AQXGuestVault.create({
          apiUrl: "https://mock.aqx.invalid/functions/v1/aqx-guest-vault-api",
          publishableKey: "sb_publishable_browser_test_only",
          bip39
        });
        const created = await sdk.createVault({ format: "sdk-browser-test", marker: "secret-payload", items: [{ url: "https://example.test/saved" }] });
        if (!created.vaultId || created.recoveryPhrase.split(" ").length !== 24) throw new Error("SDK_CREATE_FAILED");
        const vaultRecord = stored.get(created.vaultId);
        if (!vaultRecord || atob(vaultRecord.ciphertext).includes("secret-payload")) throw new Error("SDK_PAYLOAD_NOT_ENCRYPTED");
        const restoredVault = await sdk.restoreVault(created.vaultId, created.recoveryPhrase);
        if (restoredVault.payload.marker !== "secret-payload" || restoredVault.revision !== 1) throw new Error("SDK_RESTORE_FAILED");
        const updated = await sdk.updateVault(created.vaultId, created.recoveryPhrase, { format: "sdk-browser-test", marker: "updated-secret" }, restoredVault.revision);
        if (!updated.updated || updated.revision !== 2) throw new Error("SDK_UPDATE_FAILED");
        const restoredAgain = await sdk.restoreVault(created.vaultId, created.recoveryPhrase);
        if (restoredAgain.payload.marker !== "updated-secret" || restoredAgain.revision !== 2) throw new Error("SDK_UPDATE_ROUND_TRIP_FAILED");
        sdkRoundTrip = true;
      } finally {
        window.fetch = originalFetch;
      }
      return { saved: true, nonExtractableCryptoKey: true, restoreRoundTrip: true, listMetadataOnly: true, revoke: true, guestVaultSdkCryptoRoundTrip: sdkRoundTrip };
    });
    console.log("PASS: Chromium IndexedDB CryptoKey persistence, trusted restore/session callback, metadata listing, local revoke, and Guest Vault SDK crypto round-trip");
    console.log(JSON.stringify(result));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
