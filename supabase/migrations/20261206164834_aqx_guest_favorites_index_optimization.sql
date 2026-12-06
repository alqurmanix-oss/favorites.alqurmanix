-- Remove exact duplicate indexes and cover the composite collection ownership FK.
-- No rows or application data are changed.

drop index if exists public.aqx_guest_favorites_collections_name_uq;
drop index if exists public.aqx_guest_favorites_items_url_uq;

create index if not exists aqx_guest_favorites_items_collection_guest_fk_idx
  on public.aqx_guest_favorites_items(collection_id, guest_id);

-- The composite index above has collection_id as its leading key and replaces
-- the older single-column collection_id index for lookup and FK maintenance.
drop index if exists public.aqx_guest_favorites_items_collection_id_idx;
