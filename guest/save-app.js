import "./aqx-guest-vault-app.js";
(() => {
  "use strict";
  try { window.opener = null; } catch {}
  const q = new URLSearchParams(location.search);
  const status = document.getElementById("status");
  const spinner = document.getElementById("spinner");
  const actions = document.getElementById("actions");
  function setStatus(message) {
    status.textContent = message;
  }
  function finish(ok, message) {
    setStatus(message);
    spinner.hidden = true;
    if (ok) { setTimeout(() => window.close(), 1100); return; }
    const b = document.createElement("button");
    b.type = "button"; b.textContent = "إغلاق";
    b.addEventListener("click", () => window.close());
    actions.appendChild(b);
  }
  async function run() {
    let url;
    try {
      url = new URL(q.get("url") || "");
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error();
    } catch { throw new Error("رابط الصفحة غير صالح."); }
    url.hash = "";
    const title = (q.get("title") || url.hostname).trim().slice(0, 500) || url.hostname;
    const vaultId = window.AQXGuestVaultApp.currentVaultId();
    if (!vaultId) {
      const returnTo = location.pathname + location.search + location.hash;
      location.replace("/guest/onboarding.html?return=" + encodeURIComponent(returnTo));
      return;
    }
    setStatus("جارٍ حفظ الصفحة في خزنتك المشفّرة…");
    spinner.hidden = false;
    try {
      const result = await window.AQXGuestVaultApp.withRememberedVault(vaultId, async ({ favorites }) =>
        favorites.add({
          original_url: url.href, canonical_url: url.href, title,
          source_platform: "browser", source_url: url.href,
          saved_at: new Date().toISOString(), item_type: "link"
        })
      );
      finish(true, result.duplicate ? "الصفحة محفوظة بالفعل في مكتبتك 💜" : "تم حفظ الصفحة بنجاح في خزنتك المشفّرة 💜");
    } catch (error) {
      if (/TRUSTED_DEVICE_(NOT_FOUND|EXPIRED|DECRYPT_FAILED)/.test(error.message || "")) {
        const returnTo = location.pathname + location.search + location.hash;
        location.replace("/guest/onboarding.html?return=" + encodeURIComponent(returnTo));
        return;
      }
      finish(false, error.message || "تعذر حفظ الصفحة.");
    }
  }
  run().catch(error => finish(false, error.message || "تعذر حفظ الصفحة."));
})();
