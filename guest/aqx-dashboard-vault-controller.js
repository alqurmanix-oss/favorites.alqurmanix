/**
 * Sessionless bridge for the existing AQX Favorites dashboard.
 * It owns only the data/authentication boundary; it does not render UI,
 * import legacy caches, create guest sessions, or persist recovery material.
 */
import { createAqxDashboardVaultAdapter } from "./aqx-dashboard-vault-adapter.js";

const RECOVERY_REQUIRED = new Set([
  "TRUSTED_DEVICE_NOT_FOUND",
  "TRUSTED_DEVICE_EXPIRED",
  "TRUSTED_DEVICE_DECRYPT_FAILED",
  "TRUSTED_DEVICE_KEY_INVALID",
  "TRUSTED_DEVICE_NOT_FOUND"
]);

export function createAqxDashboardVaultController(options = {}) {
  const vaultApp = options.vaultApp;
  if (!vaultApp || typeof vaultApp.currentVaultId !== "function" ||
      typeof vaultApp.withRememberedVault !== "function") {
    throw new TypeError("GUEST_VAULT_APP_REQUIRED");
  }

  const onReady = typeof options.onReady === "function" ? options.onReady : () => {};
  const onChange = typeof options.onChange === "function" ? options.onChange : () => {};
  const onNeedsRecovery = typeof options.onNeedsRecovery === "function" ? options.onNeedsRecovery : () => {};
  const onError = typeof options.onError === "function" ? options.onError : () => {};
  let adapter = null;
  let activeVaultId = "";
  let starting = false;

  function requireReady() {
    if (!adapter) throw new Error("GUEST_VAULT_NOT_READY");
    return adapter;
  }

  async function publishSnapshot() {
    const snapshot = await requireReady().load();
    await onChange(snapshot);
    return snapshot;
  }

  async function mutate(method, ...args) {
    const current = requireReady();
    if (typeof current[method] !== "function") throw new Error("GUEST_VAULT_OPERATION_UNAVAILABLE");
    const result = await current[method](...args);
    const snapshot = await publishSnapshot();
    return { ...result, snapshot };
  }

  return Object.freeze({
    async start() {
      if (starting) return { status: "busy" };
      starting = true;
      try {
        const vaultId = String(vaultApp.currentVaultId() || "");
        if (!vaultId) {
          adapter = null;
          activeVaultId = "";
          const result = { status: "recovery-required", reason: "VAULT_NOT_LINKED" };
          await onNeedsRecovery(result);
          return result;
        }

        const result = await vaultApp.withRememberedVault(vaultId, async context => {
          if (!context || !context.favorites || context.vaultId !== vaultId) {
            throw new Error("GUEST_VAULT_CONTEXT_INVALID");
          }
          const nextAdapter = createAqxDashboardVaultAdapter({ favorites: context.favorites });
          const snapshot = await nextAdapter.load();
          adapter = nextAdapter;
          activeVaultId = vaultId;
          await onReady({ ...snapshot, vaultId });
          return { status: "ready", ...snapshot, vaultId };
        });
        return result;
      } catch (error) {
        adapter = null;
        activeVaultId = "";
        const reason = String(error && error.message || error);
        if (RECOVERY_REQUIRED.has(reason)) {
          const result = { status: "recovery-required", reason };
          await onNeedsRecovery(result);
          return result;
        }
        await onError(error);
        return { status: "error", error };
      } finally {
        starting = false;
      }
    },
    load: publishSnapshot,
    add: (...args) => mutate("add", ...args),
    update: (...args) => mutate("update", ...args),
    archive: (...args) => mutate("archive", ...args),
    remove: (...args) => mutate("remove", ...args),
    importBatch: (...args) => mutate("importBatch", ...args),
    updateCollections: (...args) => mutate("updateCollections", ...args),
    async listRememberedDevices() {
      if (typeof vaultApp.listRememberedDevices !== "function") {
        throw new Error("TRUSTED_DEVICE_MANAGEMENT_UNAVAILABLE");
      }
      return vaultApp.listRememberedDevices();
    },
    async revokeRememberedDevice(vaultId = activeVaultId) {
      if (typeof vaultApp.revokeRememberedDevice !== "function") {
        throw new Error("TRUSTED_DEVICE_MANAGEMENT_UNAVAILABLE");
      }
      const result = await vaultApp.revokeRememberedDevice(vaultId);
      if (String(vaultId) === activeVaultId) {
        adapter = null;
        activeVaultId = "";
      }
      return result;
    },
    close() {
      adapter = null;
      activeVaultId = "";
    },
    get ready() { return Boolean(adapter); },
    get vaultId() { return activeVaultId; }
  });
}
