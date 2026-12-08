# AQX Favorites website embeds

These snippets are intended for publisher pages. They do not create a guest login or session.

## Inline save button

Place the container where the button should appear, then place the script after it (or keep both in the same HTML block):

```html
<div id="aqx-save-button"></div>
<script>
(function () {
  function mountAqxSaveButton() {
    var host = document.getElementById("aqx-save-button");
    if (!host || host.dataset.aqxMounted === "1") return;
    host.dataset.aqxMounted = "1";

    var pageUrl = new URL(window.location.href);
    if (!["http:", "https:"].includes(pageUrl.protocol) ||
        pageUrl.username || pageUrl.password) return;

    var frame = document.createElement("iframe");
    var params = new URLSearchParams({
      mode: "save",
      url: pageUrl.href,
      title: document.title || pageUrl.hostname
    });

    frame.src = "https://favorites.alqurmanix.com/guest/embed.html?" + params.toString();
    frame.width = "170";
    frame.height = "70";
    frame.title = "احفظ الصفحة في AQX Favorites";
    frame.loading = "lazy";
    frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    frame.style.cssText = "display:block;width:170px;height:70px;border:0;background:transparent;overflow:hidden";

    host.replaceChildren(frame);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountAqxSaveButton, { once: true });
  } else {
    mountAqxSaveButton();
  }
})();
</script>
```

Clicking the button opens the AQX first-party save flow. If the visitor has not set up a vault, AQX guides them through creating or recovering one before saving.

## Floating recent-favorites launcher

Place the container and script once per page. The script injects an accessible floating heart button. On click it opens the AQX recent-favorites page as a first-party page, rather than reading vault storage inside a third-party iframe. This avoids browser third-party storage partitioning.

```html
<div id="aqx-favorites-floating"></div>
<script>
(function () {
  var box = document.getElementById("aqx-favorites-floating");
  if (!box || box.dataset.loaded === "1") return;
  box.dataset.loaded = "1";

  var script = document.createElement("script");
  script.src = "https://favorites.alqurmanix.com/guest/floating-widget.js?v=13";
  script.async = true;
  box.appendChild(script);
})();
</script>
```

## Publisher CSP

If the publisher site uses Content-Security-Policy, allow `https://favorites.alqurmanix.com` in `frame-src` for the save-button iframe and in `script-src` for the floating widget script. Do not add a sandbox attribute to the save iframe; the save flow must be able to open its AQX popup. The floating widget itself does not require an iframe.

The save button requires a user click to open the save window. If the browser blocks popups, AQX displays a direct link fallback. The floating launcher also falls back to a normal new tab when its popup is blocked.

## Operational notes

- Both integrations use the visitor's own AQX Guest Vault; they do not share data between visitors.
- The floating launcher reads the vault only after the visitor clicks and opens the AQX first-party page.
- A remembered device is needed for one-click access. Otherwise the visitor can restore with the vault ID and 24-word recovery phrase.
- The snippets do not bypass publisher CSP, popup restrictions, or browser security settings.
