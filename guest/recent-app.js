import "./aqx-guest-vault-app.js";
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  function showError(message) {
    $("items").replaceChildren();
    const box = document.createElement("div");
    box.className = "empty"; box.textContent = message;
    const link = document.createElement("a");
    link.href = "/guest/onboarding.html?return=" + encodeURIComponent(location.pathname + location.search);
    link.textContent = "فتح خزنتك أو استعادتها";
    link.style.cssText = "display:block;margin:12px auto;color:#6d4bd1;font-weight:800;text-decoration:underline;text-align:center";
    $("items").append(box, link);
  }
  function render(items) {
    const box = $("items"); box.replaceChildren();
    const latest = items.slice().sort((a,b) => String(b.saved_at || "").localeCompare(String(a.saved_at || ""))).slice(0,5);
    if (!latest.length) {
      const empty = document.createElement("div"); empty.className = "empty";
      empty.textContent = "لا توجد محفوظات حتى الآن."; box.appendChild(empty); return;
    }
    latest.forEach(item => {
      const row = document.createElement("article"); row.className = "item";
      const img = document.createElement("img"); img.className = "thumb"; img.alt = "";
      img.referrerPolicy = "no-referrer"; img.loading = "lazy";
      try { img.src = item.metadata?.og_image || item.metadata?.image || item.metadata?.thumbnail || new URL("/favicon.ico", new URL(item.canonical_url || item.original_url).origin).href; } catch {}
      img.onerror = () => { img.removeAttribute("src"); img.style.visibility = "hidden"; };
      const info = document.createElement("div"); info.className = "info";
      const title = document.createElement("strong"); title.textContent = item.title || item.canonical_url || item.original_url;
      const url = document.createElement("small"); url.textContent = item.canonical_url || item.original_url;
      const read = document.createElement("a"); read.className = "read";
      read.href = item.canonical_url || item.original_url; read.target = "_blank";
      read.rel = "noopener noreferrer"; read.textContent = "أكمل القراءة ←";
      info.append(title,url,read); row.append(img,info); box.appendChild(row);
    });
  }
  async function run() {
    const vaultId = window.AQXGuestVaultApp.currentVaultId();
    if (!vaultId) { showError("لا توجد خزنة مرتبطة بهذا المتصفح."); return; }
    try {
      const items = await window.AQXGuestVaultApp.withRememberedVault(vaultId, ({ favorites }) => favorites.list());
      render(items);
    } catch (error) {
      showError(error.message || "تعذر تحميل محفوظات الخزنة.");
    }
  }
  run();
})();
