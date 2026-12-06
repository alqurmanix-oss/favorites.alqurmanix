-- AQX Guest Favorites production hardening.
-- Additive only: preserves all existing guest libraries, reviews, collections and devices.

create or replace function public.aqx_favorites_consume_rate_limit(
  p_key_hash_hex text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_hits integer;
begin
  if p_key_hash_hex is null or p_key_hash_hex !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid_rate_limit_key' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100000
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid_rate_limit_window' using errcode = '22023';
  end if;

  insert into public.aqx_favorites_rate_limits(key_hash_hex, window_started_at, hits, updated_at)
  values (p_key_hash_hex, v_now, 1, v_now)
  on conflict (key_hash_hex) do update
    set hits = case
          when public.aqx_favorites_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
            then 1
          else public.aqx_favorites_rate_limits.hits + 1
        end,
        window_started_at = case
          when public.aqx_favorites_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
            then v_now
          else public.aqx_favorites_rate_limits.window_started_at
        end,
        updated_at = v_now
  returning hits into v_hits;

  return v_hits <= p_limit;
end;
$function$;

alter table public.aqx_favorites_rate_limits enable row level security;
revoke all on table public.aqx_favorites_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on table public.aqx_favorites_rate_limits to service_role;
revoke all on function public.aqx_favorites_consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.aqx_favorites_consume_rate_limit(text, integer, integer) to service_role;

create index if not exists aqx_guest_favorites_sessions_active_expiry_idx
  on public.aqx_guest_favorites_sessions(expires_at)
  where status = 'active';

create index if not exists aqx_guest_favorites_devices_active_last_seen_idx
  on public.aqx_guest_favorites_devices(last_seen_at)
  where revoked_at is null;

create or replace function public.aqx_favorites_guest_maintenance()
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_expired_sessions integer := 0;
  v_revoked_devices integer := 0;
  v_deleted_rate_rows integer := 0;
begin
  update public.aqx_guest_favorites_sessions
     set status = 'expired',
         revoked_at = coalesce(revoked_at, v_now)
   where status = 'active'
     and expires_at <= v_now;
  get diagnostics v_expired_sessions = row_count;

  update public.aqx_guest_favorites_devices d
     set revoked_at = coalesce(d.revoked_at, v_now)
    from public.aqx_guest_favorites_sessions s
   where s.guest_id = d.guest_id
     and d.revoked_at is null
     and (
       s.status <> 'active'
       or s.expires_at <= v_now
       or d.last_seen_at <= v_now - interval '180 days'
     );
  get diagnostics v_revoked_devices = row_count;

  delete from public.aqx_favorites_rate_limits
   where window_started_at < v_now - interval '48 hours';
  get diagnostics v_deleted_rate_rows = row_count;

  return jsonb_build_object(
    'expired_sessions', v_expired_sessions,
    'revoked_devices', v_revoked_devices,
    'deleted_rate_limit_rows', v_deleted_rate_rows,
    'ran_at', v_now
  );
end;
$function$;

revoke all on function public.aqx_favorites_guest_maintenance() from public, anon, authenticated;
grant execute on function public.aqx_favorites_guest_maintenance() to service_role;

do $schedule$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id
    from cron.job
   where jobname = 'aqx-favorites-guest-maintenance'
   limit 1;

  if v_job_id is null then
    perform cron.schedule(
      'aqx-favorites-guest-maintenance',
      '25 2 * * *',
      'select public.aqx_favorites_guest_maintenance();'
    );
  end if;
end;
$schedule$;
