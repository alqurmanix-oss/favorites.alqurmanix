import "./aqx-guest-vault-app.js";

(() => {
  "use strict";
  const params = new URLSearchParams(location.search);
  const mode = params.get("mode");
  const $ = id => document.getElementById(id);
  const LIBRARY_URL = "https://favorites.alqurmanix.com/guest/index.html";

  function notifyParent(open) {
    if (window.parent !== window) {
      window.parent.postMessage({ type: open ? "aqx-favorites-open" : "aqx-favorites-close" }, "*");
    }
  }

  function openSavePage() {
    let url;
    try {
      url = new URL(params.get("url") || "");
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error();
    } catch {
      $("status").textContent = "رابط الصفحة غير صالح";
      return;
    }
    const target = new URL("/guest/save.html", location.origin);
    target.searchParams.set("url", url.href);
    target.searchParams.set("title", params.get("title") || "");
    const popup = window.open(target.href, "aqxFavoritesSave", "popup=yes,width=420,height=280,resizable=yes,scrollbars=no");
    const status = $("status");
    status.replaceChildren();
    if (!popup) {
      status.append("المتصفح حظر النافذة المنبثقة. ");
      const link = document.createElement("a");
      link.href = target.href;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "افتح صفحة الحفظ مباشرة";
      link.style.cssText = "color:#6d4bd1;font-weight:800;text-decoration:underline";
      status.appendChild(link);
      return;
    }
    status.textContent = "تم فتح نافذة AQX لإتمام الحفظ…";
  }

  function showRecentError(message) {
    const box = $("items");
    box.replaceChildren();
    const msg = document.createElement("div");
    msg.className = "msg";
    msg.textContent = message || "تعذر تحميل المحفوظات";
    const link = document.createElement("a");
    link.href = LIBRARY_URL;
    link.textContent = "فتح مكتبتي أو إنشاء مكتبة جديدة";
    link.style.cssText = "display:block;margin:10px auto;color:#6d4bd1;font-weight:800;text-decoration:underline;text-align:center";
    box.append(msg, link);
  }

  function renderRecent(items) {
    const box = $("items");
    box.replaceChildren();
    const latest = items.slice().sort((a, b) =>
      String(b.saved_at || "").localeCompare(String(a.saved_at || ""))
    ).slice(0, 4);
    if (!latest.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "لا توجد محفوظات حتى الآن.";
      box.appendChild(empty);
      return;
    }
    latest.forEach(item => {
      const card = document.createElement("div");
      card.className = "item";
      const thumb = document.createElement("img");
      thumb.className = "thumb";
      thumb.alt = "";
      thumb.referrerPolicy = "no-referrer";
      thumb.loading = "lazy";
      try {
        const itemUrl = new URL(item.canonical_url || item.original_url);
        const imageUrl = item.metadata?.og_image || item.metadata?.image ||
          item.metadata?.thumbnail || new URL("/favicon.ico", itemUrl.origin).href;
        const safeImage = new URL(imageUrl, itemUrl.href);
        if (["https:", "http:"].includes(safeImage.protocol)) thumb.src = safeImage.href;
      } catch {}
      thumb.onerror = () => {
        thumb.removeAttribute("src");
        thumb.classList.add("fallback");
        thumb.alt = "♡";
      };
      const body = document.createElement("div");
      body.className = "item-body";
      const title = document.createElement("b");
      title.textContent = item.title || item.canonical_url || item.original_url || "مفضلة";
      const url = document.createElement("small");
      url.textContent = item.canonical_url || item.original_url || "";
      const read = document.createElement("a");
      read.className = "read";
      try {
        const safeUrl = new URL(item.canonical_url || item.original_url);
        if (!["http:", "https:"].includes(safeUrl.protocol) || safeUrl.username || safeUrl.password) throw new Error();
        read.href = safeUrl.href;
        read.target = "_blank";
        read.rel = "noopener noreferrer";
        read.textContent = "أكمل القراءة ←";
        body.append(title, url, read);
      } catch {
        body.append(title, url);
      }
      card.append(thumb, body);
      box.appendChild(card);
    });
  }

  async function loadRecent() {
    const box = $("items");
    box.replaceChildren();
    const loading = document.createElement("div");
    loading.className = "msg";
    loading.textContent = "جارٍ تحميل المحفوظات…";
    box.appendChild(loading);
    const app = window.AQXGuestVaultApp;
    const vaultId = app.currentVaultId();
    if (!vaultId) {
      showRecentError("لا توجد خزنة مرتبطة بهذا المتصفح.");
      return;
    }
    try {
      const items = await app.withRememberedVault(vaultId, ({ favorites }) => favorites.list());
      renderRecent(items);
    } catch (error) {
      showRecentError(error.message || "تعذر تحميل المحفوظات.");
    }
  }

  function setupRecentMode() {
    $("recentWrap").hidden = false;
    const signalViolation = () => {
      if (window.parent !== window) window.parent.postMessage({ type: "aqx-favorites-tamper" }, "*");
    };
    const brand = $("aqxBrand");
    const brandHead = brand && brand.parentElement;
    const checkBrand = () => {
      if (!brand || !brand.isConnected || !brand.querySelector("a.brand-link")) signalViolation();
    };
    const observer = new MutationObserver(checkBrand);
    if (brandHead) observer.observe(brandHead, { childList: true });
    if (brand) observer.observe(brand, { childList: true });
    checkBrand();

    const open = () => {
      $("panel").classList.add("open");
      notifyParent(true);
      loadRecent();
    };
    const close = () => {
      $("panel").classList.remove("open");
      notifyParent(false);
    };
    $("float").addEventListener("click", open);
    window.addEventListener("message", event => {
      if (event.source === parent && event.data?.type === "aqx-favorites-parent-open") open();
    });
    $("closePanel").addEventListener("click", close);
    $("recentBackdrop").addEventListener("click", close);
    window.addEventListener("keydown", event => {
      if (event.key === "Escape") close();
    });
    window.addEventListener("pagehide", () => observer.disconnect(), { once: true });
  }

  if (mode === "save") {
    $("saveWrap").hidden = false;
    $("save").addEventListener("click", openSavePage);
    try {
      const url = new URL(params.get("url") || "");
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error();
    } catch {
      $("save").disabled = true;
      $("status").textContent = "رابط الصفحة غير صالح";
    }
  } else if (mode === "recent") {
    setupRecentMode();
  } else {
    document.body.textContent = "Invalid embed mode";
  }
})();
