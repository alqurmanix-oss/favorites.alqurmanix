import test from "node:test";
import assert from "node:assert/strict";
import { bindAqxDashboardDom } from "./aqx-dashboard-dom-bindings.js";

function makeTarget(action, id) {
  return { dataset: { action, id }, closest(selector) { return selector === "[data-action][data-id]" ? this : null; } };
}

test("dashboard actions preserve read, archive, soft-delete, and explicit permanent-delete semantics", async () => {
  const listeners = new Map();
  const formListeners = new Map();
  const form = {
    addEventListener: (name, fn) => formListeners.set(name, fn),
    removeEventListener: name => formListeners.delete(name),
    reset() {}
  };
  const fields = Object.fromEntries(["itemTitle", "itemUrl", "itemDesc", "itemCollection", "itemTags"].map(id => [id, { value: "" }]));
  const root = {
    getElementById(id) { return id === "itemForm" ? form : id === "closeModal" ? null : fields[id]; },
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: name => listeners.delete(name),
    contains: () => true
  };
  const calls = [];
  const runtime = {
    snapshot: { items: [{ id: "a", read: false, archived: false }] },
    async update(...args) { calls.push(["update", ...args]); },
    async archive(...args) { calls.push(["archive", ...args]); },
    async remove(...args) { calls.push(["remove", ...args]); }
  };
  const dispose = bindAqxDashboardDom({ root, runtime, confirmDelete: () => true });
  const click = listeners.get("click");
  await click({ target: makeTarget("read", "a") });
  await click({ target: makeTarget("archive", "a") });
  await click({ target: makeTarget("delete", "a") });
  await click({ target: makeTarget("permanent-delete", "a") });
  assert.deepEqual(calls, [
    ["update", "a", { read: true }],
    ["archive", "a", true],
    ["archive", "a", true],
    ["remove", "a"]
  ]);
  dispose();
  assert.equal(listeners.size, 0);
  assert.equal(formListeners.size, 0);
});

test("dashboard soft-delete is cancelled when the owner declines confirmation", async () => {
  const listeners = new Map();
  const form = { addEventListener() {}, removeEventListener() {} };
  const fields = Object.fromEntries(["itemTitle", "itemUrl", "itemDesc", "itemCollection", "itemTags"].map(id => [id, { value: "" }]));
  const root = { getElementById: id => id === "itemForm" ? form : fields[id], addEventListener: (n, fn) => listeners.set(n, fn), removeEventListener() {}, contains: () => true };
  let removed = false;
  const runtime = { snapshot: { items: [{ id: "a", read: false, archived: false }] }, async archive() { removed = true; }, async remove() { removed = true; } };
  bindAqxDashboardDom({ root, runtime, confirmDelete: () => false });
  await listeners.get("click")({ target: makeTarget("delete", "a") });
  assert.equal(removed, false);
});
