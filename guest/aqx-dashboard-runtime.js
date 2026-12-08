/**
 * AQX Favorites dashboard runtime bridge.
 * It connects the existing dashboard view model to the sessionless encrypted Guest Vault.
 * It never reads legacy guest tokens, queues, or session state.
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
    viewState = preserveLocalReadState(normalizeSnapshot(snapshot), viewState.items);
    onSnapshot(structuredClone(viewState));
    return viewState;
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
    async load() { await requireStarted(); return controller.load(); },
    async add(item) { await requireStarted(); return controller.add(item); },
    async update(id, patch) { await requireStarted(); return controller.update(id, patch); },
    async archive(id, archived = true) { await requireStarted(); return controller.archive(id, archived); },
    async remove(id) { await requireStarted(); return controller.remove(id); },
    async importBatch(items) { await requireStarted(); return controller.importBatch(items); },
    async updateCollections(collections) { await requireStarted(); return controller.updateCollections(collections); },
    async listRememberedDevices() { return controller.listRememberedDevices(); },
    async revokeRememberedDevice(vaultId) {
      const activeVaultId = controller.vaultId;
      const result = await controller.revokeRememberedDevice(vaultId);
      if (!vaultId || String(vaultId) === activeVaultId) {
        started = false;
        viewState = normalizeSnapshot({});
      }
      return result;
    },
    close() { closed = true; started = false; controller.close(); },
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
