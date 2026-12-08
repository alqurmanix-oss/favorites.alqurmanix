import "./aqx-guest-vault-app.js";

(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  let returnTo = params.get("return") || "/guest/index.html";
  try {
    const target = new URL(returnTo, location.origin);
    if (target.origin !== location.origin || !target.pathname.startsWith("/guest/")) returnTo = "/guest/index.html";
    else returnTo = target.pathname + target.search + target.hash;
  } catch { returnTo = "/guest/index.html"; }

  let pending = null;
  const setStatus = message => { $("status").textContent = message || ""; };
  const phrase = value => String(value || "").normalize("NFKD").trim().toLowerCase().split(/\s+/u).join(" ");

  function showCreated(credentials) {
    pending = credentials;
    $("choice").hidden = true;
    $("trustDevice").hidden = true;
    $("created").style.display = "block";
    $("keyValue").textContent = credentials.recoveryPhrase;
    $("libraryRef").textContent = "معرّف الخزنة: " + credentials.vaultId;
    $("qr").replaceChildren();
    const qrUrl = new URL("/guest/onboarding.html", location.origin);
    qrUrl.hash = new URLSearchParams({ vault: credentials.vaultId, phrase: credentials.recoveryPhrase }).toString();
    if (typeof QRCode === "function") {
      new QRCode($("qr"), { text: qrUrl.href, width: 180, height: 180, correctLevel: QRCode.CorrectLevel.M });
    } else {
      $("qr").textContent = "استخدم معرّف الخزنة وعبارة الاسترداد الظاهرين أعلاه.";
    }
    setStatus("احتفظ بعبارة الاسترداد قبل المتابعة. لن تُحفظ العبارة كنص على هذا الجهاز.");
  }

  function showTrustPrompt(credentials) {
    pending = credentials;
    $("choice").hidden = true;
    $("created").style.display = "none";
    $("trustDevice").hidden = false;
    $("deviceLabel").textContent = navigator.userAgent.includes("Android") ? "جهاز Android الحالي" : "المتصفح الحالي";
    setStatus("تم التحقق من الخزنة. اعتماد الجهاز يحفظ مفتاحًا محليًا مشفرًا فقط.");
  }

  function downloadCredentials() {
    if (!pending) return;
    const text = "AQX Favorites — بيانات استرداد الخزنة\n\nVault ID:\n" + pending.vaultId +
      "\n\nRecovery phrase (24 words):\n" + pending.recoveryPhrase +
      "\n\nاحتفظ بهذه البيانات في مكان آمن. لا تشاركها مع أي شخص.\n";
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "AQX-Favorites-Vault-Recovery.txt";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function createLibrary() {
    $("newLibrary").disabled = true;
    setStatus("جارٍ إنشاء خزنتك المشفّرة…");
    try {
      const created = await window.AQXGuestVaultApp.createVault();
      showCreated(created);
    } catch (error) {
      setStatus(error.message || "تعذر إنشاء الخزنة. حاول مجددًا.");
    } finally { $("newLibrary").disabled = false; }
  }

  async function openLibrary() {
    const vaultId = $("vaultIdInput").value.trim();
    const recoveryPhrase = phrase($("recoveryPhraseInput").value);
    if (recoveryPhrase.split(" ").length !== 24) {
      setStatus("عبارة الاسترداد يجب أن تتكون من 24 كلمة بالترتيب الصحيح.");
      return;
    }
    $("openLibrary").disabled = true;
    setStatus("جارٍ التحقق من عبارة الاسترداد وفتح الخزنة…");
    try {
      const restored = await window.AQXGuestVaultApp.restoreVault(vaultId, recoveryPhrase);
      showTrustPrompt({ vaultId: restored.vaultId, recoveryPhrase });
    } catch (error) {
      setStatus(error.message || "تعذر فتح الخزنة. تحقق من المعرّف والعبارة.");
    } finally { $("openLibrary").disabled = false; }
  }

  $("newLibrary").addEventListener("click", createLibrary);
  $("openLibrary").addEventListener("click", openLibrary);
  $("toggleKey").addEventListener("click", () => {
    const input = $("recoveryPhraseInput");
    input.style.webkitTextSecurity = input.style.webkitTextSecurity === "disc" ? "none" : "disc";
    input.style.color = input.style.webkitTextSecurity === "disc" ? "transparent" : "inherit";
    $("toggleKey").textContent = input.style.webkitTextSecurity === "disc" ? "إظهار / إخفاء العبارة" : "إخفاء العبارة";
  });
  $("copyKey").addEventListener("click", async () => {
    if (!pending) return;
    downloadCredentials();
    try {
      await navigator.clipboard.writeText(pending.recoveryPhrase);
      setStatus("تم نسخ عبارة الاسترداد وتنزيل ملف بيانات الخزنة.");
    } catch { setStatus("تم تنزيل ملف بيانات الخزنة. انسخ العبارة الظاهرة يدويًا."); }
  });
  $("downloadKey").addEventListener("click", downloadCredentials);
  $("continue").addEventListener("click", () => {
    if (pending) showTrustPrompt(pending);
  });
  $("trustNow").addEventListener("click", async () => {
    if (!pending) return;
    $("trustNow").disabled = true;
    setStatus("جارٍ تشفير مفتاح الوصول وحفظه محليًا…");
    try {
      await window.AQXGuestVaultApp.rememberDevice(pending.vaultId, pending.recoveryPhrase);
      pending.recoveryPhrase = "";
      location.replace(returnTo);
    } catch (error) {
      setStatus(error.message || "تعذر اعتماد هذا الجهاز. احتفظ بعبارة الاسترداد وحاول مجددًا.");
    } finally { $("trustNow").disabled = false; }
  });
  $("notNow").addEventListener("click", () => {
    $("trustDevice").hidden = true;
    if (pending && pending.recoveryPhrase) {
      $("created").style.display = "block";
      $("choice").hidden = true;
      setStatus("لم يتم اعتماد الجهاز. احتفظ بعبارة الاسترداد؛ لم يتم حفظها في المتصفح.");
    } else {
      $("choice").hidden = false;
      setStatus("لم يتم اعتماد الجهاز. يمكنك المحاولة لاحقًا باستخدام عبارة الاسترداد.");
    }
  });

  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  if (hash.get("vault") && hash.get("phrase")) {
    $("vaultIdInput").value = hash.get("vault");
    $("recoveryPhraseInput").value = hash.get("phrase");
    history.replaceState(null, "", location.pathname + location.search);
    openLibrary();
  }
})();
