-- Breaking protocol change: all clients must use sync_apply. Old clients become read-only.
alter table public.tasks add column revision bigint not null default 1 check (revision > 0);
alter table public.project_notes add column revision bigint not null default 1 check (revision > 0);
alter table public.notes add column revision bigint not null default 1 check (revision > 0);

create schema if not exists sync_private;
revoke all on schema sync_private from public, anon, authenticated;
create table sync_private.operations (
  user_id uuid not null references auth.users(id),
  operation_id uuid not null,
  request jsonb not null,
  response jsonb not null,
  previous_row jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, operation_id)
);
revoke all on sync_private.operations from public, anon, authenticated;

-- A SECURITY DEFINER function is the only write entrance. Every row is scoped to
-- auth.uid(); callers cannot supply an owner, revision, or server timestamp.
create or replace function public.sync_apply(
  operation_id uuid, entity_table text, entity_id text, base_revision bigint, payload jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  request_value jsonb;
  saved_request jsonb;
  response_value jsonb;
  previous_value jsonb;
  result_value jsonb;
  row_value jsonb;
  column_names text;
  selected_columns text;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if entity_table not in ('tasks', 'project_notes', 'notes') or entity_table is null then
    raise exception 'Invalid entity table' using errcode = '22023';
  end if;
  if entity_id is null or length(entity_id) = 0 or base_revision is null or base_revision < 0
     or operation_id is null or payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'Invalid sync operation' using errcode = '22023';
  end if;
  request_value := jsonb_build_object('table', entity_table, 'id', entity_id, 'base', base_revision, 'payload', payload);

  -- Serializes requests for this account, including concurrent retries of a new
  -- operation. The acknowledgement and data mutation commit in one transaction.
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  select o.request, o.response into saved_request, response_value
    from sync_private.operations o where o.user_id = uid and o.operation_id = sync_apply.operation_id;
  if found then
    if saved_request <> request_value then raise exception 'Operation ID reused with different contents' using errcode = '22023'; end if;
    return response_value;
  end if;

  execute format('select to_jsonb(t) from public.%I t where id = $1 and user_id = $2 for update', entity_table)
    into previous_value using entity_id, uid;
  if (previous_value is null and base_revision <> 0)
     or (previous_value is not null and (previous_value->>'revision')::bigint <> base_revision) then
    response_value := jsonb_build_object('status', 'conflict', 'row', previous_value);
  else
    if entity_table = 'project_notes' and not exists (
      select 1 from public.tasks t where t.id = payload->>'task_id' and t.user_id = uid
    ) then raise exception 'Parent task does not belong to this account' using errcode = '23503'; end if;

    row_value := payload || jsonb_build_object(
      'id', entity_id, 'user_id', uid, 'revision', base_revision + 1,
      'created_at', coalesce(previous_value->'created_at', to_jsonb(now())), 'updated_at', now()
    );
    if previous_value is null then
      execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)
        on conflict (id) do nothing returning to_jsonb(%I.*)', entity_table, entity_table, entity_table)
        into result_value using row_value;
    else
      column_names := case entity_table
        when 'tasks' then 'title, description, category, is_done, sort_order, scheduled_date, scheduled_time, deleted_at, revision'
        when 'project_notes' then 'content, deleted_at, revision'
        when 'notes' then 'title, content, deleted_at, revision' end;
      selected_columns := 'p.' || replace(column_names, ', ', ', p.');
      execute format('update public.%I t set (%s) =
        (select %s from jsonb_populate_record(null::public.%I, $1) p)
        where t.id = $2 and t.user_id = $3 and t.revision = $4 returning to_jsonb(t.*)',
        entity_table, column_names, selected_columns, entity_table)
        into result_value using row_value, entity_id, uid, base_revision;
    end if;
    response_value := jsonb_build_object('status', case when result_value is null then 'conflict' else 'applied' end,
      'row', result_value);
  end if;
  insert into sync_private.operations(user_id, operation_id, request, response, previous_row)
    values (uid, operation_id, request_value, response_value, previous_value);
  return response_value;
end;
$$;

revoke all on function public.sync_apply(uuid, text, text, bigint, jsonb) from public, anon;
grant execute on function public.sync_apply(uuid, text, text, bigint, jsonb) to authenticated;
revoke insert, update, delete, truncate, references, trigger on public.tasks, public.project_notes, public.notes from public, anon, authenticated;
grant select on public.tasks, public.project_notes, public.notes to authenticated;
