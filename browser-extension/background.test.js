const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const assert = require("node:assert/strict");

function event() {
  const listeners = [];
  return { addListener(fn) { listeners.push(fn); }, listeners };
}

async function setup() {
  const store = {
    aqx_guest_token: "legacy-token-must-not-be-used-or-deleted",
    aqx_guest_id: "legacy-guest-id",
    aqx_offline_queue: [],
    aqx_last_sync: null
  };
  const runtimeMessage = event();
  const chrome = {
    storage: { local: {
      async get(keys) {
        return Object.fromEntries(keys.map(key => [key, store[key]]));
      },
      async set(values) { Object.assign(store, values); }
    }},
    runtime: { onInstalled: event(), onStartup: event(), onMessage: runtimeMessage },
    contextMenus: { removeAll(callback) { callback?.(); }, create() {}, onClicked: event() },
    commands: { onCommand: event() },
    tabs: { async query() { return [{ url: "https://example.com/article", title: "Example article" }]; } }
  };
  const source = fs.readFileSync(path.join(__dirname, "background.js"), "utf8");
  vm.runInNewContext(source, { chrome, URL, Date, String, Array, Object, Error, Promise });
  async function message(type, extra = {}) {
    return new Promise(resolve => {
      const handler = runtimeMessage.listeners[0];
      const keepAlive = handler({ type, ...extra }, {}, resolve);
      assert.equal(keepAlive, true);
    });
  }
  return { store, message };
}

(async () => {
  const { store, message } = await setup();

  const initial = await message("AQX_STATUS");
  assert.equal(initial.ok, true);
  assert.equal(initial.connected, false);
  assert.equal(initial.mode, "local-only-no-guest-sessions");
  assert.equal(initial.pending, 0);

  const saved = await message("AQX_SAVE_CURRENT");
  assert.equal(saved.ok, true);
  assert.equal(saved.result.queued, true);
  assert.equal(saved.result.pending, 1);
  assert.equal(store.aqx_offline_queue.length, 1);
  assert.equal(store.aqx_offline_queue[0].url, "https://example.com/article");

  const duplicate = await message("AQX_SAVE_LINK", {
    item: { url: "https://example.com/article", title: "Duplicate" }
  });
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.result.duplicate, true);
  assert.equal(store.aqx_offline_queue.length, 1);

  const backup = await message("AQX_EXPORT_LOCAL_QUEUE");
  assert.equal(backup.ok, true);
  assert.equal(backup.backup.format, "aqx-favorites-local-export");
  assert.equal(backup.backup.items.length, 1);
  assert.equal(backup.backup.items[0].url, "https://example.com/article");
  assert.equal(JSON.stringify(backup.backup).includes("legacy-token"), false);
  assert.equal(store.aqx_offline_queue.length, 1, "export must not delete local items");

  const invalid = await message("AQX_SAVE_LINK", {
    item: { url: "javascript:alert(1)", title: "unsafe" }
  });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /HTTP أو HTTPS/);

  const oldRecovery = await message("AQX_RECOVER", { token: "legacy-token" });
  assert.equal(oldRecovery.ok, false);
  assert.match(oldRecovery.error, /لا توجد جلسات/);
  assert.equal(store.aqx_guest_token, "legacy-token-must-not-be-used-or-deleted");
  assert.equal(store.aqx_guest_id, "legacy-guest-id");

  console.log("PASS: sessionless local queue, duplicate protection, safe JSON export, unsafe URL rejection, and legacy credential preservation");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
