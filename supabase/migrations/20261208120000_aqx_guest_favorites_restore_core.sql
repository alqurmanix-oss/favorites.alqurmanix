-- Restores the guest save/read storage expected by the public embed API.
-- Client roles have no direct table access; Edge Function service role only.
create table if not exists public.aqx_guest_favorites_sessions (
  guest_id uuid primary key,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  recovery_key_hash text,
  status text not null default 'active' check (status in ('active','revoked','expired')),
  user_agent text,
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create table if not exists public.aqx_guest_favorites_collections (
  id uuid primary key default gen_random_uuid(),
  guest_id uuid not null references public.aqx_guest_favorites_sessions(guest_id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists aqx_guest_fav_collections_unique_active
  on public.aqx_guest_favorites_collections(guest_id, lower(name)) where deleted_at is null;
create table if not exists public.aqx_guest_favorites_items (
  id uuid primary key default gen_random_uuid(),
  guest_id uuid not null references public.aqx_guest_favorites_sessions(guest_id) on delete cascade,
  collection_id uuid references public.aqx_guest_favorites_collections(id) on delete set null,
  url text not null check (char_length(url) <= 2048),
  normalized_url text not null,
  title text not null default '',
  note text not null default '',
  item_type text not null default 'link',
  tags text[] not null default '{}',
  metadata jsonb not null default '{}',
  is_pinned boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists aqx_guest_fav_items_unique_url
  on public.aqx_guest_favorites_items(guest_id, normalized_url) where deleted_at is null;
create index if not exists aqx_guest_fav_items_recent
  on public.aqx_guest_favorites_items(guest_id, created_at desc) where deleted_at is null;
create table if not exists public.aqx_guest_favorites_devices (
  id uuid primary key default gen_random_uuid(),
  guest_id uuid not null references public.aqx_guest_favorites_sessions(guest_id) on delete cascade,
  device_token_hash text not null unique,
  device_label text not null default 'جهاز',
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz
);
create table if not exists public.aqx_guest_favorites_rate_limits (
  bucket text primary key,
  window_started_at timestamptz not null default now(),
  hits integer not null default 0
);
do $$
declare t text;
begin
  foreach t in array array[
    'aqx_guest_favorites_sessions','aqx_guest_favorites_collections',
    'aqx_guest_favorites_items','aqx_guest_favorites_devices',
    'aqx_guest_favorites_rate_limits'
  ] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant all on public.%I to service_role',t);
  end loop;
end $$;
