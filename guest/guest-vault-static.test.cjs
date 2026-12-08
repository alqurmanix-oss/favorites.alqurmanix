const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = __dirname;
const read = name => fs.readFileSync(path.join(root, name), "utf8");

const onboarding = read("onboarding.html");
const onboardingApp = read("onboarding-app.js");
const vaultBridge = read("aqx-guest-vault-app.js");
const dashboardController = read("aqx-dashboard-vault-controller.js");
const dashboardRuntime = read("aqx-dashboard-runtime.js");
const savePage = read("save.html");
const saveApp = read("save-app.js");
const recentPage = read("recent.html");
const recentApp = read("recent-app.js");
const embedPage = read("embed.html");
const embedApp = read("embed-app.js");
const dashboardPage = read("index.html");
const dashboardApp = read("aqx-dashboard-app.js");
const dashboardEntry = read("aqx-dashboard-entry.js");

for (const [name, source] of [
  ["onboarding.html", onboarding], ["onboarding-app.js", onboardingApp],
  ["aqx-guest-vault-app.js", vaultBridge], ["aqx-dashboard-vault-controller.js", dashboardController],
  ["aqx-dashboard-runtime.js", dashboardRuntime], ["save.html", savePage],
  ["save-app.js", saveApp], ["recent.html", recentPage], ["recent-app.js", recentApp],
  ["embed.html", embedPage], ["embed-app.js", embedApp],
  ["index.html", dashboardPage], ["aqx-dashboard-app.js", dashboardApp],
  ["aqx-dashboard-entry.js", dashboardEntry]
]) {
  assert.doesNotMatch(source, /aqx-favorites-guest|x-aqx-guest-token|\/guest\/session|SESSION_ONLY_KEY|sessionStorage|guest_token|device_token/i,
    name + " must not reintroduce guest sessions or legacy bearer tokens");
}

assert.match(onboarding, /id="vaultIdInput"/);
assert.match(onboarding, /id="recoveryPhraseInput"/);
assert.match(onboarding, /aqx-guest-vault-sdk\.js/);
assert.match(onboarding, /aqx-trusted-device\.js/);
assert.match(onboardingApp, /createVault\(\)/);
assert.match(onboardingApp, /rememberDevice\(/);
assert.match(onboardingApp, /recoveryPhrase/);
assert.match(vaultBridge, /@scure\/bip39@2\.4\.0/);
assert.match(vaultBridge, /localStorage\.setItem\(STORAGE_KEY, id\)/);
assert.doesNotMatch(vaultBridge, /localStorage\.setItem\([^\n]*(phrase|mnemonic|accessKey)/i);
assert.match(vaultBridge, /AQXTrustedDevice\.withTrustedDevice/);
assert.match(vaultBridge, /listRememberedDevices/);
assert.match(vaultBridge, /revokeRememberedDevice/);
assert.match(dashboardController, /revokeRememberedDevice/);
assert.match(dashboardController, /GUEST_VAULT_NOT_READY/);
assert.doesNotMatch(dashboardController, /sessionStorage|x-aqx-guest-token|\/guest\/session/);
assert.match(dashboardRuntime, /createAqxDashboardVaultController/);
assert.match(dashboardRuntime, /importBatch\(items\)/);
assert.match(dashboardRuntime, /updateCollections\(collections\)/);
assert.match(dashboardRuntime, /onNeedsRecovery/);
assert.doesNotMatch(dashboardRuntime, /localStorage|sessionStorage|x-aqx-guest-token|\/guest\/session|aqx_favorites_pending/i);
assert.match(saveApp, /favorites\.add\(/);
assert.match(saveApp, /setStatus\("جارٍ حفظ الصفحة في خزنتك المشفّرة…"/);
assert.doesNotMatch(saveApp, /finish\(true, "جارٍ حفظ الصفحة/);
assert.match(recentApp, /favorites\.list\(/);
assert.doesNotMatch(savePage + recentPage + embedPage + embedApp, /aqx-favorites-guest|x-aqx-guest-token|\/guest\/session|sessionStorage|guest_token/i);
assert.match(embedPage, /aqx-guest-vault-sdk\.js/);
assert.match(embedPage, /aqx-trusted-device\.js/);
assert.match(embedPage, /type="module" src="embed-app\.js"/);
assert.match(embedApp, /const app = window\.AQXGuestVaultApp/);
assert.match(embedApp, /app\.currentVaultId\(\)/);
assert.match(embedApp, /favorites\.list\(\)/);
assert.match(embedApp, /aqx-favorites-parent-open/);
assert.match(embedApp, /aqx-favorites-tamper/);

assert.match(dashboardPage, /aqx-dashboard-entry\.js/);
assert.match(dashboardPage, /aqx-guest-vault-sdk\.js/);
assert.match(dashboardPage, /aqx-trusted-device\.js/);
assert.doesNotMatch(dashboardPage, /AQXGuestVault|x-aqx-guest-token|\/guest\/session|sessionStorage|adsbygoogle|googlesyndication|doubleclick/i);
assert.match(dashboardEntry, /mountAqxDashboard\(\)/);
assert.match(dashboardEntry, /aqx-guest-vault-app\.js/);
assert.match(dashboardApp, /runtime\.start\(\)/);
assert.match(dashboardApp, /runtime\.importBatch/);
assert.match(dashboardApp, /runtime\.updateCollections/);
assert.match(dashboardApp, /permanent-delete/);
assert.doesNotMatch(dashboardApp, /sessionStorage|x-aqx-guest-token|\/guest\/session/i);

console.log("PASS: guest web pages and dashboard runtime use vault UUID + 24-word recovery, trusted-device key storage, and no guest sessions/tokens");
