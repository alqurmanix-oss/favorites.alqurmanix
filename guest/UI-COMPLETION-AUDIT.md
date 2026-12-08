# AQX Favorites interface completion audit

Branch: `feature/guest-vault-migration-bridge-v0-2`

This is an implementation audit, not a claim that the interfaces are complete. Existing HTML/CSS and visual styling remain protected.

## Screen-by-screen status

| Surface | Current state | Remaining work before acceptance |
|---|---|---|
| Main library dashboard (`guest/index.html`) | Switched to `aqx-dashboard-entry.js` + `aqx-dashboard-app.js`; legacy encoded session/token bundle removed. Existing visual layout and styles retained; Favorites advertising blocks/styles removed. Wired add/edit, list/search/filter, read, archive/restore, explicit permanent delete, collection CRUD, HTML import, HTML/CSV export, and remembered-device controls. | Pass the new full-app Chromium harness; verify real Supabase vault create/restore and production-host CSP/module loading; complete accessibility and all settings states. |
| Vault onboarding (`guest/onboarding.html`) | Create/restore and remembered-device prompt are implemented. | Add browser-level coverage for create, 24-word validation, restore failure, copy/download, remember-device success/failure, return URL validation, and secret clearing. Review QR behavior so recovery data is not accidentally exposed or retained. |
| Save page (`guest/save.html`) | Uses the sessionless app and remembered vault to save a URL. | Cover invalid URL, duplicate, no remembered vault, expired/revoked local key, popup-close behavior, and error/retry states in browser tests. |
| Recent page (`guest/recent.html`) | Uses the sessionless app and lists the five latest saved records. | Add tests for empty/error states, invalid image metadata, link safety, and no remembered vault. |
| Embed/widget (`guest/embed.html`) | Migrated to `embed-app.js`; save mode opens the sessionless save page and recent mode reads through the remembered Guest Vault. Existing markup/styles are preserved. | Add browser tests for save/recent modes, parent messaging, blocked popup, missing vault, and revoked device. |
| Browser extension | Existing extension workflows have separate queue/export tests. | Verify its save handoff uses the same vault contract and never creates a guest session; add end-to-end browser coverage after dashboard integration. |

## Completion gates

1. No guest session, guest bearer token, server-issued guest-device token, or sessionStorage identity.
2. A remembered device is only a local encrypted-key convenience; revocation is explicit and local.
3. No automatic expiry or deletion of Guest Vault records.
4. No visual redesign or unapproved markup/CSS changes.
5. No automatic import or deletion of legacy cache data; migration must be explicit and recoverable.
6. Every visible control has a tested, real action or is clearly disabled/not yet available.
7. Browser-level tests cover success, empty, loading, failure, and recovery states.
8. No merge or production deployment without explicit approval.

## Recommended implementation order

1. Main dashboard integration (highest impact; currently still runs the legacy app).
2. Embed/widget migration (currently violates the sessionless contract).
3. Complete browser regression coverage for onboarding, save, and recent.
4. Extension handoff and cross-surface consistency.
5. Final accessibility, responsive, keyboard, and Arabic/RTL review.

## Current release status

The main dashboard now loads the sessionless application instead of the legacy guest-session bundle. Core dashboard operations are wired through the Guest Vault runtime; browser CI is being expanded to validate the complete application. This is not yet proof of live Supabase production readiness. Keep the pull request unmerged and do not deploy until browser CI, real-host integration, onboarding/save/recent/embed coverage, and the release gates pass.
