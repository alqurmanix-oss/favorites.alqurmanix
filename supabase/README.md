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
