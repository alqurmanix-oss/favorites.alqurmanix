/**
 * AQX Favorites dashboard runtime bridge.
 *
 * This module is the single integration boundary between the existing
 * dashboard view model and the sessionless encrypted Guest Vault controller.
 * It intentionally does not read legacy guest tokens, queues, or session state.
 */
import { createAqxDashboardVaultController } from "./aqx-dashboard-vault-controller.js";

function normalizeSnapshot(snapshot) {
  return {
    items: Array.isArray(snapshot?.items) ? snapshot.items : [],
    collections: Array.isArray(snapshot?.collections) ? snapshot.collections : [],
    revision: Number(snapshot?.revision || 0)
  };
}

function preserveLocalReadState(snapshot, previousItems) {
  const readByUrl = new Map((previousItems || []).map(item => [String(item.url || ""), Boolean(item.read)]));
  return {
    ...snapshot,
    items: snapshot.items.map(item => ({
      ...item,
      read: Boolean(item.read || readByUrl.get(String(item.url || "")))
    }))
  };
}

export function createAqxDashboardRuntime(options = {}) {
  const vaultApp = options.vaultApp || globalThis.AQXGuestVaultApp;
  if (!vaultApp) throw new Error("AQX_GUEST_VAULT_APP_NOT_AVAILABLE");

  let viewState = normalizeSnapshot(options.initialSnapshot || {});
  let started = false;
  let closed = false;

  const onSnapshot = typeof options.onSnapshot === "function" ? options.onSnapshot : () => {};
  const onStatus = typeof options.onStatus === "function" ? options.onStatus : () => {};
  const onNeedsRecovery = typeof options.onNeedsRecovery === "function"
    ? options.onNeedsRecovery
    : () => {
        if (typeof window === "undefined" || window.location.pathname === "/guest/onboarding.html") return;
        const returnTo = window.location.pathname + window.location.search + window.location.hash;
        window.location.replace("/guest/onboarding.html?return=" + encodeURIComponent(returnTo));
      };

  function acceptSnapshot(snapshot) {
    const next = preserveLocalReadState(normalizeSnapshot(snapshot), viewState.items);
    viewState = next;
    onSnapshot(structuredClone(next));
    return next;
  }

  const controller = createAqxDashboardVaultController({
    vaultApp,
    onReady: acceptSnapshot,
    onChange: acceptSnapshot,
    onNeedsRecovery: result => {
      onStatus({ status: "recovery-required", reason: result.reason });
      onNeedsRecovery(result);
    },
    onError: error => onStatus({ status: "error", error })
  });

  async function requireStarted() {
    if (closed || !started || !controller.ready) throw new Error("GUEST_VAULT_NOT_READY");
  }

  return Object.freeze({
    async start() {
      if (closed) throw new Error("AQX_DASHBOARD_RUNTIME_CLOSED");
      const result = await controller.start();
      started = result.status === "ready";
      onStatus({ status: result.status, reason: result.reason || "" });
      return result;
    },
    async load() {
      await requireStarted();
      return acceptSnapshot(await controller.load());
    },
    async add(item) {
      await requireStarted();
      const result = await controller.add(item);
      return { ...result, snapshot: acceptSnapshot(result.snapshot) };
    },
    async update(id, patch) {
      await requireStarted();
      const result = await controller.update(id, patch);
      return { ...result, snapshot: acceptSnapshot(result.snapshot) };
    },
    async archive(id, archived = true) {
      await requireStarted();
      const result = await controller.archive(id, archived);
      return { ...result, snapshot: acceptSnapshot(result.snapshot) };
    },
    async remove(id) {
      await requireStarted();
      const result = await controller.remove(id);
      return { ...result, snapshot: acceptSnapshot(result.snapshot) };
    },
    async importBatch(items) {
      await requireStarted();
      const result = await controller.importBatch(items);
      return { ...result, snapshot: acceptSnapshot(result.snapshot) };
    },
    async updateCollections(collections) {
      await requireStarted();
      const result = await controller.updateCollections(collections);
      return { ...result, snapshot: acceptSnapshot(result.snapshot) };
    },
    async listRememberedDevices() {
      return controller.listRememberedDevices();
    },
    async revokeRememberedDevice(vaultId) {
      const result = await controller.revokeRememberedDevice(vaultId);
      if (String(vaultId || "") === controller.vaultId || !vaultId) {
        started = false;
        viewState = normalizeSnapshot({});
      }
      return result;
    },
    close() {
      closed = true;
      started = false;
      controller.close();
    },
    get ready() { return started && controller.ready && !closed; },
    get snapshot() { return structuredClone(viewState); },
    get vaultId() { return controller.vaultId; }
  });
}

export function installAqxDashboardRuntime(options = {}) {
  const runtime = createAqxDashboardRuntime(options);
  if (typeof window !== "undefined") {
    if (window.AQXDashboardVaultRuntime) throw new Error("AQX_DASHBOARD_RUNTIME_ALREADY_INSTALLED");
    window.AQXDashboardVaultRuntime = runtime;
  }
  return runtime;
}
