/**
 * DOM event bindings for the existing AQX Favorites dashboard.
 * This module changes behavior only; it does not create or alter UI markup.
 * It is intentionally not loaded by guest/index.html until the protected
 * legacy application bundle has been safely retired.
 */
export function bindAqxDashboardDom(options = {}) {
  const root = options.root || document;
  const runtime = options.runtime || globalThis.AQXDashboardVaultRuntime;
  if (!runtime) throw new Error("AQX_DASHBOARD_RUNTIME_REQUIRED");

  const form = root.getElementById("itemForm");
  const title = root.getElementById("itemTitle");
  const url = root.getElementById("itemUrl");
  const description = root.getElementById("itemDesc");
  const collection = root.getElementById("itemCollection");
  const tags = root.getElementById("itemTags");
  const closeModal = root.getElementById("closeModal");
  const onError = typeof options.onError === "function" ? options.onError : () => {};
  const onSaved = typeof options.onSaved === "function" ? options.onSaved : () => {};
  const confirmDelete = typeof options.confirmDelete === "function" ? options.confirmDelete : () => false;

  if (!form || !title || !url || !description || !collection || !tags) {
    throw new Error("AQX_DASHBOARD_FORM_NOT_FOUND");
  }

  const handleSubmit = async event => {
    event.preventDefault();
    try {
      await runtime.add({
        title: title.value,
        url: url.value,
        description: description.value,
        collection: collection.value,
        tags: tags.value.split(",").map(value => value.trim()).filter(Boolean).slice(0, 50)
      });
      form.reset();
      closeModal?.click();
      onSaved(runtime.snapshot);
    } catch (error) {
      onError(error);
    }
  };

  const handleAction = async event => {
    const button = event.target?.closest?.("[data-action][data-id]");
    if (!button || !root.contains(button)) return;
    const action = button.dataset.action;
    const id = button.dataset.id;
    const item = runtime.snapshot.items.find(entry => entry.id === id);
    if (!item) return;

    try {
      if (action === "read") {
        await runtime.update(id, { read: !item.read });
      } else if (action === "archive") {
        await runtime.archive(id, !item.archived);
      } else if (action === "delete") {
        // Preserve the existing dashboard behavior: this action archives the item.
        if (!confirmDelete(item)) return;
        await runtime.archive(id, true);
      } else if (action === "permanent-delete") {
        if (!confirmDelete(item)) return;
        await runtime.remove(id);
      } else {
        return;
      }
      onSaved(runtime.snapshot);
    } catch (error) {
      onError(error);
    }
  };

  form.addEventListener("submit", handleSubmit);
  root.addEventListener("click", handleAction);

  return () => {
    form.removeEventListener("submit", handleSubmit);
    root.removeEventListener("click", handleAction);
  };
}
