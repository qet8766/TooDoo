-- Clients announce a release version. Unsupported releases cannot write, even
-- when they bypass the UI. Roll this out only after the installers are public.
create table public.app_release_policy (
  platform text primary key check (platform in ('windows', 'android')),
  minimum_version text not null check (minimum_version ~ '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$')
);
insert into public.app_release_policy values ('windows', '0.3.0'), ('android', '0.2.0');
alter table public.app_release_policy enable row level security;
revoke all on public.app_release_policy from public, anon, authenticated;
grant select on public.app_release_policy to anon, authenticated;
create policy release_policy_read on public.app_release_policy for select using (true);

create function public.sync_check_version(client_platform text, client_version text)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  minimum text;
begin
  select minimum_version into minimum from public.app_release_policy where platform = client_platform;
  if minimum is null then raise exception 'Unsupported client platform'; end if;
  if client_version is null or client_version !~ '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' then
    raise exception 'TOODOO_UPDATE_REQUIRED:%', minimum;
  end if;
  if string_to_array(client_version, '.')::numeric[] < string_to_array(minimum, '.')::numeric[] then
    raise exception 'TOODOO_UPDATE_REQUIRED:%', minimum;
  end if;
end;
$$;
revoke all on function public.sync_check_version(text, text) from public;
grant execute on function public.sync_check_version(text, text) to anon, authenticated;

-- Keep the original implementation private to the owner. Its own function name
-- is used for parameter qualification, so do not rename it.
revoke execute on function public.sync_apply(uuid, text, text, bigint, jsonb) from authenticated;
create function public.sync_apply(
  operation_id uuid, entity_table text, entity_id text, base_revision bigint,
  payload jsonb, client_platform text, client_version text
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  perform public.sync_check_version(client_platform, client_version);
  return public.sync_apply(operation_id, entity_table, entity_id, base_revision, payload);
end;
$$;
revoke all on function public.sync_apply(uuid, text, text, bigint, jsonb, text, text) from public, anon;
grant execute on function public.sync_apply(uuid, text, text, bigint, jsonb, text, text) to authenticated;
