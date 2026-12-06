# Production Supabase migration ledger

Generated from the live AQX-Favorites project on 2026-12-06 (UTC). This file is an inventory only; it is **not executable SQL**.

## Reconciliation status

- The production database reports **70 applied migration records**.
- The repository previously contained two legacy SQL files whose versions are not present in the production ledger:
  - `20261125163000_aqx_favorites_guest_devices.sql`
  - `20261125200000_aqx_favorites_guest_library_sync.sql`
- Those two legacy files reference the older `aqx_favorites_guest_*` / `aqx_favorites_*` table family. The live guest engine currently uses `aqx_guest_favorites_*`. They are retained unchanged and must **not** be applied automatically.
- The two production hardening migrations are now named to match the exact version IDs recorded by Supabase.
- The historical SQL bodies for the earlier applied migrations are not stored in the Supabase migration ledger and were not found in this repository's Git history. The ledger metadata below cannot safely be converted into fabricated migration SQL.
- Therefore, the live database and deployed functions are operational, but a clean-room rebuild from this repository alone is **not yet guaranteed**. Preserve this distinction until the missing historical SQL is recovered or a reviewed schema baseline is produced.

## Applied production migrations

| Version | Migration |
| --- | --- |
| `20261108102339` | `create_favorites_core` |
| `20261108102509` | `add_guest_favorites_sync` |
| `20261108102631` | `add_favorites_management_query` |
| `20261108102754` | `add_favorite_collections` |
| `20261108102804` | `harden_favorite_collections_access` |
| `20261108102817` | `add_favorite_collection_read_functions` |
| `20261108103145` | `harden_public_default_api_privileges` |
| `20261108103153` | `least_privilege_favorites_table_grants` |
| `20261108103205` | `fully_revoke_future_public_object_defaults` |
| `20261108103219` | `add_global_favorite_sources_registry` |
| `20261108103230` | `index_favorite_source_reference` |
| `20261108103237` | `support_blogger_favorite_sources` |
| `20261108111028` | `harden_favorites_payload_constraints` |
| `20261108111220` | `add_atomic_favorites_rate_limiting` |
| `20261108111245` | `lock_rate_limit_policy_to_server_buckets` |
| `20261108111333` | `isolate_rate_limit_definer_function` |
| `20261108111401` | `add_private_favorites_audit_trail` |
| `20261108114034` | `enable_rls_on_private_favorites_tables` |
| `20261108121426` | `add_page_archives_and_hybrid_semantic_search` |
| `20261108121804` | `harden_archive_rpc_and_private_policies` |
| `20261108133244` | `index_favorite_archives_favorite_owner_fk` |
| `20261108134056` | `add_subscription_catalog_and_entitlements_foundation` |
| `20261108134112` | `harden_subscription_billing_event_access_and_index` |
| `20261108134122` | `publish_read_only_subscription_pricing_catalog` |
| `20261108134310` | `add_plan_entitlements_engine_and_external_identity_ownership` |
| `20261108134337` | `align_subscription_snapshot_with_entitlement_access` |
| `20261108135107` | `add_ops_budget_alerts_and_daily_snapshots` |
| `20261108135159` | `harden_ops_monitoring_rls` |
| `20261108135329` | `add_usage_anomaly_detection_and_profitability_reporting` |
| `20261108135606` | `add_feature_usage_and_plan_cost_attribution` |
| `20261108135634` | `add_explicit_deny_policies_for_feature_usage_private_tables` |
| `20261108140317` | `add_daily_recovery_metadata_manifest` |
| `20261108151105` | `create_encrypted_guest_vault_storage` |
| `20261108151114` | `add_guest_vault_access_throttling` |
| `20261108151221` | `add_service_only_guest_vault_rpc` |
| `20261108154638` | `guest_vault_attempts_cascade_cleanup` |
| `20261108154645` | `guest_vault_expiry_cleanup_function` |
| `20261108154757` | `guest_vault_payload_integrity_constraints` |
| `20261108155023` | `index_restore_drills_and_schedule_guest_vault_cleanup` |
| `20261108155834` | `create_aqx_partner_site_registry` |
| `20261108155855` | `harden_aqx_partner_registry_constraints` |
| `20261108160022` | `expand_partner_site_verification_methods` |
| `20261108160636` | `create_aqx_ads_engine_core` |
| `20261108160920` | `aqx_ads_notification_channels` |
| `20261108160945` | `harden_aqx_ads_feed_rpc` |
| `20261108161054` | `aqx_ads_control_center_schema` |
| `20261108161105` | `aqx_ads_admin_rpc_layer` |
| `20261108161125` | `gate_aqx_in_app_notification_delivery` |
| `20261108161621` | `add_aqx_advertiser_rate_card` |
| `20261108161917` | `expand_aqx_ads_network_targeting` |
| `20261108161924` | `resolve_public_partner_site_targeting` |
| `20261108161958` | `index_aqx_ads_target_site_foreign_keys` |
| `20261108162009` | `include_partner_targets_in_ads_admin_snapshot` |
| `20261108162713` | `add_aqx_ads_admin_audit_log` |
| `20261108162742` | `explicitly_deny_client_access_to_private_ads_tables` |
| `20261108162749` | `add_aqx_ads_dashboard_overview_metrics` |
| `20261108163908` | `remove_ads_and_partner_system_keep_favorites` |
| `20261108164146` | `favorites_global_search_indexes` |
| `20261108164612` | `aqx_favorites_bulk_import_engine` |
| `20261202161843` | `import_aqx_favorites_feature_schema_v1` |
| `20261206102922` | `create_isolated_guest_favorites_backend` |
| `20261206103351` | `guest_favorites_reviews_media_storage` |
| `20261206103547` | `guest_favorites_performance_indexes` |
| `20261206121704` | `strict_review_moderation_and_rejection_state` |
| `20261206150412` | `complete_guest_favorites_collections_import` |
| `20261206150819` | `enforce_guest_collection_item_ownership` |
| `20261206151057` | `harden_guest_favorites_rls_permissions` |
| `20261206164152` | `complete_favorites_review_moderation_audit_identity` |
| `20261206164339` | `aqx_guest_favorites_production_hardening` |
| `20261206164834` | `aqx_guest_favorites_index_optimization` |

## Operating rule

For each new production schema change:
1. Add the SQL file to this directory using the exact version recorded in `supabase_migrations.schema_migrations`.
2. Apply the migration to the intended project.
3. Verify the migration ledger, affected objects, RLS/grants, and data counts.
4. Never replay the legacy `20261125*` files without a separate compatibility review.
