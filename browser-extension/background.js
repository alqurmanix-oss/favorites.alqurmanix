const KEYS = { token: "aqx_guest_token", guestId: "aqx_guest_id", queue: "aqx_offline_queue", lastSync: "aqx_last_sync" };

async function getState() {
  return chrome.storage.local.get([KEYS.queue, KEYS.lastSync]);
}

async function enqueue(item) {
  const state = await getState();
  const queue = Array.isArray(state[KEYS.queue]) ? state[KEYS.queue] : [];
  const key = item.url;
  if (!queue.some(x => x.url === key)) {
    queue.push({ ...item, queued_at: new Date().toISOString(), storage_state: "local_pending" });
  }
  await chrome.storage.local.set({ [KEYS.queue]: queue });
  return queue.length;
}

function validateItem(input) {
  const raw = String(input?.url || "");
  let url;
  try { url = new URL(raw); } catch { throw new Error("رابط الصفحة غير صالح."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("هذا النوع من الصفحات غير مدعوم؛ احفظ روابط HTTP أو HTTPS فقط.");
  }
  return {
    url: url.href,
    title: String(input?.title || url.href).slice(0, 500),
    note: String(input?.note || "").slice(0, 1000),
    item_type: "link",
    tags: Array.isArray(input?.tags) ? input.tags.filter(x => typeof x === "string").slice(0, 30) : [],
    source: "aqx-browser-extension"
  };
}

async function savePage(input) {
  const item = validateItem(input);
  const before = (await getState())[KEYS.queue];
  const existed = Array.isArray(before) && before.some(x => x.url === item.url);
  const pending = await enqueue(item);
  return {
    queued: true,
    duplicate: existed,
    pending,
    message: existed
      ? "الرابط موجود بالفعل في قائمة المحفوظات المحلية."
      : "تم حفظ الرابط محليًا. يمكنك تنزيل نسخة JSON ثم استيرادها إلى خزنتك الجديدة."
  };
}

async function exportLocalQueue() {
  const state = await getState();
  const items = Array.isArray(state[KEYS.queue]) ? state[KEYS.queue] : [];
  return {
    format: "aqx-favorites-local-export",
    schema_version: 1,
    exported_at: new Date().toISOString(),
    items: items.map(item => ({
      url: item.url,
      title: item.title || item.url,
      note: item.note || "",
      tags: Array.isArray(item.tags) ? item.tags : [],
      item_type: item.item_type || "link",
      queued_at: item.queued_at || null,
      source: item.source || "aqx-browser-extension"
    }))
  };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({
    id: "aqx-save-page",
    title: "احفظ الصفحة في AQX Favorites",
    contexts: ["page", "link", "selection"]
  }));
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "aqx-save-page") return;
  const url = info.linkUrl || info.pageUrl || tab?.url;
  const title = info.linkUrl ? info.linkUrl : (tab?.title || url);
  try { await savePage({ url, title, note: info.selectionText || "" }); } catch { /* popup shows actionable errors */ }
});

chrome.commands.onCommand.addListener(async command => {
  if (command !== "save-current-page") return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.url) {
    try { await savePage({ url: tab.url, title: tab.title }); } catch { /* invalid schemes are ignored */ }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      if (message.type === "AQX_STATUS") {
        const state = await getState();
        const queue = Array.isArray(state[KEYS.queue]) ? state[KEYS.queue] : [];
        sendResponse({
          ok: true,
          connected: false,
          mode: "local-only-no-guest-sessions",
          pending: queue.length,
          lastSync: state[KEYS.lastSync] || null
        });
      } else if (message.type === "AQX_SAVE_CURRENT") {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        sendResponse({ ok: true, result: await savePage({ url: tab?.url, title: tab?.title }) });
      } else if (message.type === "AQX_SAVE_LINK") {
        sendResponse({ ok: true, result: await savePage(message.item || {}) });
      } else if (message.type === "AQX_EXPORT_LOCAL_QUEUE") {
        sendResponse({ ok: true, backup: await exportLocalQueue() });
      } else if (message.type === "AQX_FLUSH") {
        const state = await getState();
        const pending = Array.isArray(state[KEYS.queue]) ? state[KEYS.queue].length : 0;
        sendResponse({
          ok: true,
          result: { synced: 0, pending, export_required: true },
          message: "لا توجد مزامنة بجلسات ضيف. نزّل النسخة المحلية ثم استوردها إلى خزنتك."
        });
      } else {
        throw new Error("هذا الإجراء القديم غير متاح. لا توجد جلسات للضيف في AQX Favorites.");
      }
    } catch (error) {
      sendResponse({ ok: false, error: error.message || "حدث خطأ غير متوقع." });
    }
  })();
  return true;
});
