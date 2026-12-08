/**
 * AQX Favorites sessionless dashboard application.
 * Reuses the existing page markup and CSS; all saved data goes through
 * AQXDashboardRuntime and the encrypted Guest Vault adapter.
 */
import { installAqxDashboardRuntime } from "./aqx-dashboard-runtime.js";
import { bindAqxDashboardDom } from "./aqx-dashboard-dom-bindings.js";

const $ = id => document.getElementById(id);
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const safeUrl = value => {
  try {
    const url = new URL(String(value || ""));
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch { return ""; }
};
function newId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
  return hex.slice(0,8) + "-" + hex.slice(8,12) + "-" + hex.slice(12,16) + "-" + hex.slice(16,20) + "-" + hex.slice(20);
}

const dateLabel = value => {
  const date = new Date(value || Date.now());
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(document.documentElement.lang || "ar");
};

export function mountAqxDashboard(options = {}) {
  const root = options.root || document;
  const runtime = options.runtime || installAqxDashboardRuntime({
    onNeedsRecovery: () => {
      const target = "/guest/onboarding.html?return=" + encodeURIComponent(location.pathname + location.search + location.hash);
      location.replace(target);
    },
    onSnapshot: next => updateSnapshot(next),
    onStatus: status => setConnection(status)
  });
  const content = $("contentArea") || root.querySelector("#contentArea");
  const form = $("itemForm");
  const backdrop = $("modalBackdrop");
  if (!content || !form || !backdrop) throw new Error("AQX_DASHBOARD_MARKUP_MISSING");

  let view = "home";
  let query = "";
  let collectionFilter = "";
  let listMode = "grid";
  let editingId = "";
  let busy = false;
  let disposeBindings = null;
  let snapshot = { items: [], collections: [], revision: 0 };

  function setConnection(status) {
    const node = $("localStatus");
    if (!node) return;
    const state = status?.status || "connecting";
    node.classList.remove("is-online", "is-offline", "is-maintenance");
    if (state === "ready") {
      node.classList.add("is-online");
      node.setAttribute("aria-label", "الخزنة متصلة");
    } else if (state === "error") {
      node.classList.add("is-offline");
      node.setAttribute("aria-label", "تعذر الاتصال بالخزنة");
    } else {
      node.classList.add("is-maintenance");
      node.setAttribute("aria-label", "جارٍ الاتصال بالخزنة");
    }
  }

  function setStatus(message, error = false) {
    const node = $("toast");
    if (node) {
      node.textContent = message;
      node.classList.toggle("error", Boolean(error));
      node.classList.add("show");
      window.setTimeout(() => node.classList.remove("show"), 4200);
    } else if (message) {
      const status = $("localStatus");
      if (status) status.title = message;
    }
  }

  function openModal(item = null) {
    editingId = item?.id || "";
    $("modalTitle").textContent = item ? "تعديل الرابط" : "حفظ رابط جديد";
    $("itemTitle").value = item?.title || "";
    $("itemUrl").value = item?.url || "";
    $("itemDesc").value = item?.description || "";
    $("itemCollection").value = item?.collection || "";
    $("itemTags").value = Array.isArray(item?.tags) ? item.tags.join(", ") : "";
    backdrop.classList.add("show");
    $("itemTitle").focus();
  }
  function closeModal() {
    backdrop.classList.remove("show");
    editingId = "";
    form.reset();
  }

  function updateCollectionSelect() {
    const select = $("itemCollection");
    if (!select) return;
    const current = select.value;
    select.innerHTML = '<option value="">بدون مجموعة</option>' + snapshot.collections
      .map(group => '<option value="' + escapeHtml(group.id) + '">' + escapeHtml(group.name) + "</option>").join("");
    if (snapshot.collections.some(group => group.id === current)) select.value = current;
  }

  function updateStats() {
    const active = snapshot.items.filter(item => !item.archived);
    const today = new Date().toISOString().slice(0, 10);
    const set = (id, value) => { const node = $(id); if (node) node.textContent = String(value); };
    set("totalStat", active.length);
    set("groupsStat", snapshot.collections.length);
    set("readingStat", active.filter(item => !item.read).length);
    set("todayStat", active.filter(item => String(item.date || item.saved_at || "").slice(0, 10) === today).length);
    set("navCount", active.length);
    set("collectionCount", snapshot.collections.length);
  }

  function toolbarMarkup() {
    return '<div class="toolbar">' +
      '<label class="search"><input id="aqxSearch" type="search" placeholder="ابحث في العناوين والروابط والملاحظات والوسوم…" value="' + escapeHtml(query) + '" aria-label="البحث في المفضلة"><span>⌕</span></label>' +
      '<select id="aqxCollectionFilter" aria-label="تصفية حسب المجموعة"><option value="">كل المجموعات</option>' +
      snapshot.collections.map(group => '<option value="' + escapeHtml(group.id) + '"' + (collectionFilter === group.id ? " selected" : "") + '>' + escapeHtml(group.name) + "</option>").join("") +
      '</select><div class="view-toggle"><button type="button" data-view-mode="grid" class="' + (listMode === "grid" ? "active" : "") + '" aria-label="عرض شبكي">▦</button><button type="button" data-view-mode="list" class="' + (listMode === "list" ? "active" : "") + '" aria-label="عرض قائمة">☷</button></div></div>';
  }

  function visibleItems() {
    let items = snapshot.items.slice();
    if (view === "favorites" || view === "home") items = items.filter(item => !item.archived);
    if (view === "reading") items = items.filter(item => !item.archived && !item.read);
    if (view === "recent") items = items.filter(item => !item.archived).sort((a,b) => (b.created || 0) - (a.created || 0)).slice(0, 30);
    if (view === "archived") items = items.filter(item => item.archived);
    if (collectionFilter) items = items.filter(item => item.collection === collectionFilter);
    if (query) {
      const q = query.toLocaleLowerCase();
      items = items.filter(item => [item.title,item.url,item.description,...(item.tags || [])].join(" ").toLocaleLowerCase().includes(q));
    }
    return items;
  }

  function itemCard(item) {
    const url = safeUrl(item.url);
    const host = url ? new URL(url).hostname : "";
    const icon = host ? host.slice(0, 1).toUpperCase() : "♡";
    return '<article class="item-card" data-item-id="' + escapeHtml(item.id) + '">' +
      '<div class="card-top"><div class="site-icon">' + escapeHtml(icon) + '</div><div class="item-info"><h3>' + escapeHtml(item.title || item.url) + '</h3>' +
      (url ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(host) + '</a>' : "") +
      '</div><button class="more" type="button" data-action="edit" data-id="' + escapeHtml(item.id) + '" aria-label="تعديل">⋯</button></div>' +
      (item.description ? '<p class="item-desc">' + escapeHtml(item.description) + '</p>' : '<p class="item-desc">—</p>') +
      '<div class="tags">' + (item.tags || []).map(tag => '<span class="tag">' + escapeHtml(tag) + '</span>').join("") + '</div>' +
      '<div class="card-foot"><span>' + escapeHtml(dateLabel(item.saved_at || item.created)) + (item.read ? " · تمت القراءة" : "") + '</span><div class="card-actions">' +
      '<button class="icon-btn" type="button" data-action="read" data-id="' + escapeHtml(item.id) + '" title="' + (item.read ? "إلغاء القراءة" : "تمت القراءة") + '">' + (item.read ? "↶" : "✓") + '</button>' +
      '<button class="icon-btn" type="button" data-action="archive" data-id="' + escapeHtml(item.id) + '" title="' + (item.archived ? "استعادة" : "أرشفة") + '">' + (item.archived ? "↩" : "▣") + '</button>' +
      (item.archived ? '<button class="icon-btn" type="button" data-action="permanent-delete" data-id="' + escapeHtml(item.id) + '" title="حذف نهائي">حذف نهائي</button>' : '<button class="icon-btn" type="button" data-action="delete" data-id="' + escapeHtml(item.id) + '" title="نقل إلى الأرشيف">⌫</button>') +
      '</div></div></article>';
  }

  function renderItems() {
    const items = visibleItems();
    const title = ({home:"نظرة عامة",favorites:"كل المفضلة",reading:"قائمة القراءة",recent:"أضيفت مؤخراً",archived:"المحفوظات المؤرشفة"})[view] || "المفضلة";
    const heading = '<div class="section-head"><div><h2>' + title + '</h2><span>' + items.length + ' عنصر</span></div><button class="primary-btn" type="button" data-command="add">＋ حفظ رابط</button></div>';
    content.innerHTML = toolbarMarkup() + heading + (items.length
      ? '<div class="cards ' + (listMode === "list" ? "list-view" : "") + '">' + items.map(itemCard).join("") + '</div>'
      : '<div class="empty"><div class="big">♡</div><h3>' + (query ? "لا توجد نتائج مطابقة" : "مكتبتك جاهزة لاستقبال أول رابط") + '</h3><p>' + (query ? "جرّب كلمات بحث أخرى أو غيّر التصفية." : "احفظ الروابط المهمة لتجدها هنا وقتما تحتاج إليها.") + '</p><button class="primary-btn" type="button" data-command="add">＋ حفظ أول رابط</button></div>');
  }

  function renderCollections() {
    content.innerHTML = '<div class="section-head"><div><h2>مجموعاتي</h2><span>' + snapshot.collections.length + ' مجموعة</span></div><button class="primary-btn" type="button" data-command="new-collection">＋ مجموعة جديدة</button></div>' +
      (snapshot.collections.length ? '<div class="collections">' + snapshot.collections.map(group => {
        const count = snapshot.items.filter(item => !item.archived && item.collection === group.id).length;
        return '<article class="collection"><div class="cover">' + escapeHtml(group.icon || "▦") + '</div><h3>' + escapeHtml(group.name) + '</h3><p>' + count + ' رابط</p><div class="collection-foot"><button class="icon-btn" type="button" data-command="open-collection" data-id="' + escapeHtml(group.id) + '">عرض المجموعة</button><button class="icon-btn" type="button" data-command="edit-collection" data-id="' + escapeHtml(group.id) + '">تعديل</button><button class="icon-btn" type="button" data-command="delete-collection" data-id="' + escapeHtml(group.id) + '">حذف</button></div></article>';
      }).join("") + '</div>' : '<div class="empty"><div class="big">▦</div><h3>ابدأ بتنظيم روابطك</h3><p>أنشئ مجموعات لتجميع الروابط حسب اهتماماتك.</p></div>');
  }

  function renderSettings() {
    content.innerHTML = '<div class="section-head"><div><h2>إعدادات الخزنة</h2><span>إدارة جهازك ونسخ مكتبتك</span></div></div>' +
      '<div class="settings-card"><h3>الجهاز الموثوق</h3><p>هذا الجهاز يفتح خزنتك باستخدام مفتاح محلي مشفر. يمكنك إلغاء تذكر هذا الجهاز في أي وقت.</p><div class="settings-actions"><button class="secondary-btn" type="button" data-command="list-devices">عرض الأجهزة المحفوظة</button><button class="secondary-btn" type="button" data-command="revoke-current">إلغاء تذكر هذا الجهاز</button></div><div id="deviceList" class="settings-note"></div></div>' +
      '<div class="settings-card"><h3>استيراد وتصدير</h3><p>استورد ملف مفضلة HTML من متصفحك أو صدّر نسخة من روابطك. لا يتم إرسال ملف الاستيراد إلى أي خدمة خارج الخزنة.</p><div class="settings-actions"><label class="secondary-btn" for="aqxImportFile">استيراد HTML</label><input id="aqxImportFile" type="file" accept=".html,.htm,text/html" hidden><button class="secondary-btn" type="button" data-command="export-html">تصدير HTML</button><button class="secondary-btn" type="button" data-command="export-csv">تصدير CSV</button></div></div>' +
      '<div class="settings-card"><h3>معلومات الاسترداد</h3><p>لا تُخزّن عبارة الاسترداد على هذا الجهاز. احتفظ بنسخة آمنة من عبارة الاسترداد المكوّنة من 24 كلمة لاستخدامها عند الانتقال إلى جهاز آخر.</p><a class="primary-btn" href="/guest/onboarding.html">استرداد أو فتح خزنة أخرى</a></div>';
  }

  function renderGuide() {
    content.innerHTML = '<div class="section-head"><div><h2>دليل الاستخدام</h2><span>ابدأ في خطوات بسيطة</span></div></div>' +
      '<div class="settings-card"><h3>حفظ رابط</h3><p>اضغط «حفظ رابط جديد»، أدخل العنوان والرابط، ويمكنك إضافة ملاحظة ووسوم واختيار مجموعة.</p></div>' +
      '<div class="settings-card"><h3>تنظيم المكتبة</h3><p>استخدم البحث والتصفية، وضع علامة القراءة، أو انقل ما انتهيت منه إلى الأرشيف. الحذف النهائي إجراء منفصل وصريح.</p></div>' +
      '<div class="settings-card"><h3>استعادة المكتبة</h3><p>احتفظ بمعرّف الخزنة وعبارة الاسترداد المكوّنة من 24 كلمة. لا تشاركها مع أي شخص.</p></div>';
  }

  function render() {
    updateStats();
    updateCollectionSelect();
    const title = $("pageTitle");
    const subtitle = $("pageSubtitle");
    if (title) title.textContent = view === "collections" ? "مجموعاتك المنظمة" : view === "settings" ? "إعدادات مكتبتك" : "أهلاً بك في مساحتك 👋";
    if (subtitle) subtitle.textContent = "مكتبتك المشفّرة متاحة على هذا الجهاز الموثوق.";
    if (view === "collections") renderCollections();
    else if (view === "settings") renderSettings();
    else if (view === "guide") renderGuide();
    else renderItems();
    root.querySelectorAll("[data-view]").forEach(link => link.classList.toggle("active", link.dataset.view === view));
  }

  function updateSnapshot(next) {
    snapshot = {
      items: Array.isArray(next?.items) ? next.items : [],
      collections: Array.isArray(next?.collections) ? next.collections : [],
      revision: Number(next?.revision || 0)
    };
    render();
  }

  function download(name, type, body) {
    const blob = new Blob([body], { type });
    const href = URL.createObjectURL(blob);
    const anchor = root.createElement("a");
    anchor.href = href; anchor.download = name; anchor.hidden = true;
    root.body.appendChild(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 1200);
  }

  async function importBookmarks(file) {
    const text = await file.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, "text/html");
    const rows = [...doc.querySelectorAll("a[href]")].map(anchor => ({
      title: (anchor.textContent || anchor.getAttribute("href") || "").trim().slice(0, 120),
      url: safeUrl(anchor.getAttribute("href")),
      description: "",
      collection: "",
      tags: []
    })).filter(row => row.url);
    const existing = new Set(snapshot.items.map(item => safeUrl(item.url)).filter(Boolean));
    const unique = [...new Map(rows.map(row => [row.url, row])).values()]
      .filter(row => !existing.has(row.url));
    if (!unique.length) {
      setStatus(rows.length ? "كل الروابط في الملف محفوظة بالفعل." : "لم نعثر على روابط صالحة في ملف HTML.");
      return;
    }
    await runtime.importBatch(unique);
    setStatus("تم استيراد " + unique.length + " رابطًا.");
  }

  async function listDevices() {
    const node = $("deviceList");
    node.textContent = "جارٍ تحميل الأجهزة…";
    try {
      const devices = await runtime.listRememberedDevices();
      if (!devices.length) { node.textContent = "لا توجد أجهزة محفوظة."; return; }
      node.innerHTML = devices.map(device => '<div class="settings-actions"><span>' + escapeHtml(device.label || device.vaultId || "جهاز موثوق") + '</span><button class="icon-btn" type="button" data-command="revoke-device" data-id="' + escapeHtml(device.vaultId || device.id || "") + '">إلغاء</button></div>').join("");
    } catch (error) { node.textContent = error.message || "تعذر تحميل الأجهزة."; }
  }

  async function command(name, id = "") {
    if (name === "add") return openModal();
    if (name === "new-collection") {
      const nameValue = window.prompt("اسم المجموعة الجديدة:");
      if (!nameValue?.trim()) return;
      const groups = snapshot.collections.concat({ id: newId(), name: nameValue.trim().slice(0, 60), icon: "▦", created: new Date().toISOString().slice(0, 10) });
      await runtime.updateCollections(groups); return;
    }
    if (name === "edit-collection") {
      const group = snapshot.collections.find(item => item.id === id);
      const nameValue = window.prompt("اسم المجموعة:", group?.name || "");
      if (!nameValue?.trim()) return;
      await runtime.updateCollections(snapshot.collections.map(item => item.id === id ? { ...item, name: nameValue.trim().slice(0, 60) } : item)); return;
    }
    if (name === "delete-collection") {
      const group = snapshot.collections.find(item => item.id === id);
      if (!group || !window.confirm("حذف المجموعة «" + group.name + "»؟ ستبقى الروابط محفوظة دون مجموعة.")) return;
      await runtime.updateCollections(snapshot.collections.filter(item => item.id !== id));
      return;
    }
    if (name === "open-collection") { collectionFilter = id; view = "favorites"; render(); return; }
    if (name === "list-devices") return listDevices();
    if (name === "revoke-current") {
      if (!window.confirm("إلغاء تذكر هذا الجهاز؟ ستحتاج إلى عبارة الاسترداد لفتحه مجددًا.")) return;
      await runtime.revokeRememberedDevice(runtime.vaultId);
      location.replace("/guest/onboarding.html?return=" + encodeURIComponent("/guest/index.html"));
      return;
    }
    if (name === "revoke-device") {
      if (!window.confirm("إلغاء هذا الجهاز؟")) return;
      await runtime.revokeRememberedDevice(id); return listDevices();
    }
    if (name === "export-html" || name === "export-csv") {
      const active = snapshot.items;
      if (name === "export-html") {
        const body = "<!doctype html><meta charset=\"utf-8\"><title>AQX Favorites export</title><h1>AQX Favorites</h1><dl>" + active.map(item => "<dt><a href=\"" + escapeHtml(item.url) + "\">" + escapeHtml(item.title) + "</a></dt><dd>" + escapeHtml(item.description) + "</dd>").join("") + "</dl>";
        download("AQX-Favorites.html", "text/html;charset=utf-8", body);
      } else {
        const csv = [["title","url","description","collection","tags"], ...active.map(item => [item.title,item.url,item.description,item.collection,(item.tags || []).join(";")])].map(row => row.map(value => '"' + String(value ?? "").replace(/"/g, '""') + '"').join(",")).join("\r\n");
        download("AQX-Favorites.csv", "text/csv;charset=utf-8", "\uFEFF" + csv);
      }
      return;
    }
  }

  disposeBindings = bindAqxDashboardDom({
    root, runtime,
    confirmDelete: item => window.confirm("نقل «" + (item.title || item.url) + "» إلى الأرشيف؟"),
    onError: error => setStatus(error.message || "تعذر تنفيذ العملية.", true),
    onSaved: updateSnapshot
  });

  form.addEventListener("submit", event => {
    if (!editingId) return;
    event.preventDefault();
    if (busy) return;
    busy = true;
    event.stopImmediatePropagation();
    runtime.update(editingId, {
      title: $("itemTitle").value.trim(), url: $("itemUrl").value.trim(),
      description: $("itemDesc").value.trim(), collection: $("itemCollection").value,
      tags: $("itemTags").value.split(",").map(value => value.trim()).filter(Boolean).slice(0, 50)
    }).then(() => { closeModal(); setStatus("تم تحديث الرابط."); })
      .catch(error => setStatus(error.message || "تعذر تحديث الرابط.", true))
      .finally(() => { busy = false; });
  }, true);

  $("addTop")?.addEventListener("click", () => openModal());
  $("closeModal")?.addEventListener("click", closeModal);
  $("cancelModal")?.addEventListener("click", closeModal);
  backdrop.addEventListener("click", event => { if (event.target === backdrop) closeModal(); });
  root.addEventListener("click", async event => {
    const nav = event.target.closest?.("[data-view]");
    if (nav && nav.matches("a[data-view]")) {
      event.preventDefault();
      view = nav.dataset.view;
      query = ""; collectionFilter = "";
      render();
      return;
    }
    const mode = event.target.closest?.("[data-view-mode]");
    if (mode) { listMode = mode.dataset.viewMode; render(); return; }
    const cmd = event.target.closest?.("[data-command]");
    if (cmd) {
      try { await command(cmd.dataset.command, cmd.dataset.id || ""); }
      catch (error) { setStatus(error.message || "تعذر تنفيذ الأمر.", true); }
      return;
    }
    const action = event.target.closest?.('[data-action="edit"]');
    if (action) {
      const item = snapshot.items.find(entry => entry.id === action.dataset.id);
      if (item) openModal(item);
    }
  });

  root.addEventListener("change", async event => {
    if (event.target?.id !== "aqxImportFile") return;
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      await importBookmarks(file);
    } catch (error) {
      setStatus(error.message || "تعذر استيراد الملف.", true);
    } finally {
      event.target.value = "";
    }
  });

  root.addEventListener("input", event => {
    if (event.target.id === "aqxSearch") {
      query = event.target.value;
      const cursor = event.target.selectionStart;
      renderItems();
      const nextSearch = $("aqxSearch");
      nextSearch?.focus();
      if (cursor !== null && cursor !== undefined) nextSearch?.setSelectionRange(cursor, cursor);
    }
  });
  root.addEventListener("click", event => {
    if (event.target.closest?.("#openPalette")) {
      const search = $("aqxSearch");
      if (search) { search.focus(); search.scrollIntoView({ block: "center", behavior: "smooth" }); }
    }
  });
  root.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      const search = $("aqxSearch");
      if (search) search.focus();
    }
    if (event.key === "Escape") closeModal();
  });

  const originalSnapshot = runtime.snapshot;
  updateSnapshot(originalSnapshot);
  setConnection({ status: "connecting" });
  runtime.start().then(result => {
    if (result.status === "ready") {
      updateSnapshot(runtime.snapshot);
      setConnection({ status: "ready" });
    } else if (result.status === "error") {
      setConnection({ status: "error" });
      setStatus(result.error?.message || "تعذر فتح الخزنة.", true);
    }
  }).catch(error => { setConnection({ status: "error" }); setStatus(error.message || "تعذر فتح الخزنة.", true); });

  return Object.freeze({
    runtime,
    close() { disposeBindings?.(); runtime.close(); },
    get snapshot() { return structuredClone(snapshot); }
  });
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.mountAqxDashboard = mountAqxDashboard;
}
