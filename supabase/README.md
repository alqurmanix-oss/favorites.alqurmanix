# AQX Favorites — production function map

This repository tracks the production Supabase Edge Function entrypoints for the AQX Favorites project.

| Function | JWT gateway verification | Application authentication |
| --- | --- | --- |
| `aqx-favorites-api` | Required | Supabase authenticated user JWT + RLS |
| `aqx-favorites-core-api` | Required | JWT claims checked by the function; database operations use the caller token |
| `aqx-favorites-import` | Required | Supabase authenticated user JWT + rate-limit RPC |
| `aqx-favorites-guest` | Disabled | Dedicated 256-bit guest token, hashed at rest and validated by the function |

The guest function deliberately uses custom token authentication; do not enable gateway JWT verification for it unless the client authentication contract is redesigned and tested.

Guest session expiry is rolling 180 days. The maintenance job marks expired sessions and revokes inactive devices while retaining guest collections and saved items. Rate-limit identifiers are stored as SHA-256 hashes; no raw IP addresses or guest tokens are stored in the rate-limit table.

Deployments must include the matching migration from `supabase/migrations`. Do not place service-role keys, admin tokens, or other secrets in this repository.


## Migration history and legacy files

The live project currently reports 70 applied migration records. See [PRODUCTION_HISTORY.md](migrations/PRODUCTION_HISTORY.md) for the exact ledger inventory and reconciliation status. The original `20261125*` guest-device/library-sync SQL files are not in the production ledger and reference a different legacy table family; do not apply them automatically. Earlier migration SQL bodies were not present in this repository's Git history or in the database ledger, so a clean-room rebuild is not guaranteed until a reviewed baseline is added.

The pre-existing `supabase/functions/aqx-favorites/` directory is retained unchanged; it is not one of the currently deployed production function slugs listed above. Do not deploy it as a replacement for `aqx-favorites-api` without a separate code and route comparison.
