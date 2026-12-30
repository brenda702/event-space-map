-- Operations the app calls through supabase.rpc().

create function public.create_file(p_name text, p_project uuid default null, p_is_template boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_project public.projects; v_file uuid;
begin
  if v_uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_project is null then
    select * into v_project from public.projects where owner_id = v_uid and is_drafts limit 1;
  else
    select * into v_project from public.projects where id = p_project and deleted_at is null;
    if v_project.id is null or (v_project.is_drafts and v_project.owner_id <> v_uid)
       or coalesce(private.workspace_role(v_project.workspace_id), '') not in ('owner','admin','editor') then
      raise exception 'You cannot create files in that project' using errcode = '42501';
    end if;
  end if;
  insert into public.design_files(project_id, owner_id, name, is_template)
  values (v_project.id, v_uid, coalesce(nullif(trim(p_name), ''), 'Untitled'), p_is_template) returning id into v_file;
  insert into public.design_pages(file_id, name, sort_order) values (v_file, 'Page 1', 1);
  return v_file;
end $$;

create function public.duplicate_file(p_file uuid, p_name text default null, p_project uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_new uuid; v_src public.design_files; v_target uuid; v_page record; v_new_page uuid;
begin
  if not private.can_view_file(p_file) then raise exception 'File not found' using errcode = '42501'; end if;
  select * into v_src from public.design_files where id = p_file;
  v_target := p_project;
  -- Stay in the same project when allowed there, otherwise go to own drafts.
  if v_target is null and exists (
    select 1 from public.projects p where p.id = v_src.project_id and p.deleted_at is null
      and (not p.is_drafts or p.owner_id = (select auth.uid()))
      and private.workspace_role(p.workspace_id) in ('owner','admin','editor')
  ) then v_target := v_src.project_id; end if;
  v_new := public.create_file(coalesce(nullif(trim(p_name), ''), left(v_src.name, 190) || ' copy'), v_target);
  delete from public.design_pages where file_id = v_new;
  for v_page in select p.*, d.canvas_data, d.document_state, d.asset_ids from public.design_pages p
    join public.design_documents d on d.page_id = p.id where p.file_id = p_file order by p.sort_order loop
    insert into public.design_pages(file_id, name, sort_order) values (v_new, v_page.name, v_page.sort_order) returning id into v_new_page;
    update public.design_documents set canvas_data = v_page.canvas_data, document_state = v_page.document_state,
      asset_ids = v_page.asset_ids, revision = 1, updated_at = now() where page_id = v_new_page;
  end loop;
  insert into public.components(file_id, key, set_key, variant_props, name, component_data)
    select v_new, key, set_key, variant_props, name, component_data from public.components where file_id = p_file;
  insert into public.design_styles(file_id, key, kind, name, value)
    select v_new, key, kind, name, value from public.design_styles where file_id = p_file;
  return v_new;
end $$;

-- Everything the dashboard needs in one round trip.
create function public.my_files() returns table (
  id uuid, name text, project_id uuid, project_name text, is_drafts boolean, workspace_id uuid, workspace_name text,
  owner_id uuid, owner_name text, role text, thumbnail_url text, access text, is_template boolean, is_favourite boolean,
  via_share boolean, archived_at timestamptz, deleted_at timestamptz, created_at timestamptz, updated_at timestamptz, opened_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select f.id, f.name, f.project_id, p.name, p.is_drafts, p.workspace_id, w.name, f.owner_id, o.full_name,
    private.file_role(f.id), f.thumbnail_url, f.access, f.is_template, fav.id is not null,
    f.owner_id <> (select auth.uid()) and (m.id is null or f.access = 'restricted'),
    f.archived_at, f.deleted_at, f.created_at, f.updated_at, r.opened_at
  from public.design_files f
  join public.projects p on p.id = f.project_id
  join public.workspaces w on w.id = p.workspace_id
  left join public.profiles o on o.id = f.owner_id
  left join public.workspace_members m on m.workspace_id = p.workspace_id and m.user_id = (select auth.uid())
  left join public.file_permissions fp on fp.file_id = f.id and fp.user_id = (select auth.uid())
  left join public.favourites fav on fav.file_id = f.id and fav.user_id = (select auth.uid())
  left join public.recent_files r on r.file_id = f.id and r.user_id = (select auth.uid())
  where (f.owner_id = (select auth.uid()) or m.id is not null or fp.id is not null)
    and private.file_role(f.id) is not null
  order by f.updated_at desc
$$;

create function public.open_file(p_file uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_role text := private.file_role(p_file); v_out jsonb;
begin
  if v_role is null then raise exception 'File not found' using errcode = 'P0002'; end if;
  insert into public.recent_files(user_id, file_id) values ((select auth.uid()), p_file)
    on conflict (user_id, file_id) do update set opened_at = now();
  select jsonb_build_object('id', f.id, 'name', f.name, 'role', v_role, 'access', f.access, 'owner_id', f.owner_id,
    'project_id', f.project_id, 'project_name', p.name, 'is_drafts', p.is_drafts, 'workspace_id', p.workspace_id, 'workspace_name', w.name,
    'deleted_at', f.deleted_at, 'thumbnail_url', f.thumbnail_url,
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'sort_order', g.sort_order) order by g.sort_order, g.created_at), '[]')
              from public.design_pages g where g.file_id = f.id))
  into v_out from public.design_files f join public.projects p on p.id = f.project_id
  join public.workspaces w on w.id = p.workspace_id where f.id = p_file;
  return v_out;
end $$;

create function public.load_document(p_page uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('revision', d.revision, 'canvas', case when d.document_state is null then d.canvas_data end,
    'state', encode(d.document_state, 'base64'))
  from public.design_documents d where d.page_id = p_page
$$;

-- Optimistic save. On a revision mismatch nothing is written; the caller gets
-- the stored state back, merges it (CRDT) and retries.
create function public.save_document(p_page uuid, p_canvas jsonb, p_state text, p_assets uuid[], p_base bigint) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_rev bigint; v_state bytea;
begin
  select revision, document_state into v_rev, v_state from public.design_documents where page_id = p_page for update;
  if not found then raise exception 'You can only view this file' using errcode = '42501'; end if;
  if v_rev <> p_base then
    return jsonb_build_object('ok', false, 'revision', v_rev, 'state', encode(v_state, 'base64'));
  end if;
  update public.design_documents set canvas_data = p_canvas, document_state = decode(p_state, 'base64'),
    asset_ids = coalesce(p_assets, '{}'), revision = v_rev + 1, updated_at = now() where page_id = p_page;
  update public.design_files set updated_at = now() where id = private.page_file(p_page);
  return jsonb_build_object('ok', true, 'revision', v_rev + 1);
end $$;

create function public.create_version(p_file uuid, p_name text default null, p_automatic boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.can_edit_file(p_file) then raise exception 'You can only view this file' using errcode = '42501'; end if;
  if p_automatic and exists (select 1 from public.file_versions where file_id = p_file and created_at > now() - interval '10 minutes') then
    return null;
  end if;
  insert into public.file_versions(file_id, created_by, version_name, is_automatic, snapshot_data)
  select p_file, (select auth.uid()), nullif(trim(p_name), ''), p_automatic,
    jsonb_build_object('version', 1, 'pages', coalesce(jsonb_agg(
      jsonb_build_object('id', p.id, 'name', p.name, 'sort_order', p.sort_order, 'canvas', d.canvas_data) order by p.sort_order), '[]'))
  from public.design_pages p join public.design_documents d on d.page_id = p.id where p.file_id = p_file
  returning id into v_id;
  delete from public.file_versions where file_id = p_file and is_automatic and id in (
    select id from public.file_versions where file_id = p_file and is_automatic order by created_at desc offset 40);
  return v_id;
end $$;

-- ---------------------------------------------------------------- sharing
create function private.hash_token(p_token text) returns text
language sql immutable set search_path = '' as $$ select encode(extensions.digest(p_token, 'sha256'), 'hex') $$;

create function public.create_share_link(p_file uuid, p_role text, p_expires_at timestamptz default null) returns text
language plpgsql security definer set search_path = '' as $$
declare v_token text;
begin
  if not private.can_manage_file(p_file) then raise exception 'Only a file owner can share it' using errcode = '42501'; end if;
  if p_role not in ('editor','viewer') then raise exception 'Unknown role' using errcode = '22023'; end if;
  if p_expires_at is not null and p_expires_at <= now() then raise exception 'Expiry must be in the future' using errcode = '22023'; end if;
  v_token := translate(rtrim(encode(extensions.gen_random_bytes(24), 'base64'), '='), '+/', '-_');
  insert into public.share_links(file_id, token_hash, role, created_by, expires_at)
  values (p_file, private.hash_token(v_token), p_role, (select auth.uid()), p_expires_at);
  return v_token;
end $$;

create function private.valid_link(p_token text) returns public.share_links
language sql stable security definer set search_path = '' as $$
  select l from public.share_links l join public.design_files f on f.id = l.file_id
  where l.token_hash = private.hash_token(p_token) and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now()) and f.deleted_at is null
$$;

create function public.redeem_share_link(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_link public.share_links; v_role text;
begin
  if (select auth.uid()) is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  v_link := private.valid_link(p_token);
  if v_link.id is null then raise exception 'This link is no longer valid' using errcode = 'P0002'; end if;
  v_role := private.file_role(v_link.file_id);
  if v_role is null then
    insert into public.file_permissions(file_id, user_id, role) values (v_link.file_id, (select auth.uid()), v_link.role)
    on conflict (file_id, user_id) do nothing;
  elsif v_role = 'viewer' and v_link.role = 'editor' then
    insert into public.file_permissions(file_id, user_id, role) values (v_link.file_id, (select auth.uid()), 'editor')
    on conflict (file_id, user_id) do update set role = 'editor';
  end if;
  return v_link.file_id;
end $$;

-- Read-only copy of a file for anyone holding a view link. Edit links only
-- reveal that a sign-in is needed.
create function public.get_shared_file(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_link public.share_links; v_out jsonb;
begin
  v_link := private.valid_link(p_token);
  if v_link.id is null then raise exception 'This link is no longer valid' using errcode = 'P0002'; end if;
  if v_link.role <> 'viewer' then return jsonb_build_object('needs_login', true); end if;
  select jsonb_build_object('id', f.id, 'name', f.name,
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'canvas', d.canvas_data) order by p.sort_order), '[]')
      from public.design_pages p join public.design_documents d on d.page_id = p.id where p.file_id = f.id),
    'components', (select coalesce(jsonb_agg(jsonb_build_object('file_id', c.file_id, 'key', c.key, 'set_key', c.set_key,
      'variant_props', c.variant_props, 'name', c.name, 'component_data', c.component_data)), '[]') from public.components c where c.file_id = f.id),
    'styles', (select coalesce(jsonb_agg(jsonb_build_object('key', s.key, 'kind', s.kind, 'name', s.name, 'value', s.value)), '[]')
      from public.design_styles s where s.file_id = f.id))
  into v_out from public.design_files f where f.id = v_link.file_id;
  return v_out;
end $$;

-- Used by the shared-assets edge function (service role only).
create function public.shared_asset_paths(p_token text) returns table (id uuid, storage_path text)
language sql stable security definer set search_path = '' as $$
  select distinct a.id, a.storage_path from private.valid_link(p_token) l
  join public.design_pages p on p.file_id = l.file_id
  join public.design_documents d on d.page_id = p.id
  join public.assets a on a.id = any(d.asset_ids)
  where l.role = 'viewer'
$$;

create function public.invite_to_file(p_file uuid, p_email text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(trim(p_email)); v_user uuid;
begin
  if not private.can_manage_file(p_file) then raise exception 'Only a file owner can invite people' using errcode = '42501'; end if;
  if p_role not in ('editor','viewer') then raise exception 'Unknown role' using errcode = '22023'; end if;
  select id into v_user from auth.users where lower(email) = v_email and email_confirmed_at is not null limit 1;
  if v_user is null then
    insert into public.invitations(file_id, email, role, invited_by) values (p_file, v_email, p_role, (select auth.uid()))
    on conflict (file_id, email) where file_id is not null do update set role = excluded.role;
  elsif v_user <> (select owner_id from public.design_files where id = p_file) then
    insert into public.file_permissions(file_id, user_id, role) values (p_file, v_user, p_role)
    on conflict (file_id, user_id) do update set role = excluded.role;
  end if;
end $$;

create function public.invite_to_workspace(p_workspace uuid, p_email text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(trim(p_email)); v_user uuid; v_actor text := private.workspace_role(p_workspace); v_current text;
begin
  if coalesce(v_actor, '') not in ('owner','admin') then raise exception 'Only workspace owners and admins can invite people' using errcode = '42501'; end if;
  if p_role not in ('admin','editor','viewer') or (p_role = 'admin' and v_actor <> 'owner') then
    raise exception 'You cannot give that role' using errcode = '42501';
  end if;
  select id into v_user from auth.users where lower(email) = v_email and email_confirmed_at is not null limit 1;
  if v_user is null then
    insert into public.invitations(workspace_id, email, role, invited_by) values (p_workspace, v_email, p_role, (select auth.uid()))
    on conflict (workspace_id, email) where workspace_id is not null do update set role = excluded.role;
  else
    select role into v_current from public.workspace_members where workspace_id = p_workspace and user_id = v_user;
    if v_current is null then
      insert into public.workspace_members(workspace_id, user_id, role) values (p_workspace, v_user, p_role);
    end if;
  end if;
end $$;

-- Turns pending invitations for the caller's confirmed email into access.
create function public.claim_invitations() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_email text; v_count integer := 0; v_inv public.invitations;
begin
  select lower(email) into v_email from auth.users where id = v_uid and email_confirmed_at is not null;
  if v_email is null then return 0; end if;
  perform set_config('request.jwt.claims', '', true); -- act as the system for the membership guard
  for v_inv in delete from public.invitations where email = v_email returning * loop
    if v_inv.file_id is not null then
      insert into public.file_permissions(file_id, user_id, role)
      select v_inv.file_id, v_uid, v_inv.role from public.design_files where id = v_inv.file_id and owner_id <> v_uid
      on conflict (file_id, user_id) do nothing;
    else
      insert into public.workspace_members(workspace_id, user_id, role) values (v_inv.workspace_id, v_uid, v_inv.role)
      on conflict (workspace_id, user_id) do nothing;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- People on a file, for mentions, comments and the share dialog. Emails are
-- only shown to people who manage access.
create function public.file_people(p_file uuid) returns table (user_id uuid, full_name text, avatar_url text, role text, source text, email text)
language sql stable security definer set search_path = '' as $$
  with f as (select f.*, p.workspace_id from public.design_files f join public.projects p on p.id = f.project_id
             where f.id = p_file and private.can_view_file(p_file)),
  people as (
    select owner_id as uid, 'owner' as role, 'owner' as source, 0 as rank from f
    union all select fp.user_id, fp.role, 'file', 1 from public.file_permissions fp join f on f.id = fp.file_id
    union all select m.user_id, case when m.role in ('owner','admin') then 'owner' else m.role end, 'workspace', 2
      from public.workspace_members m join f on f.workspace_id = m.workspace_id and f.access = 'workspace'
    union all select c.user_id, null, 'comment', 3 from public.comments c join f on f.id = c.file_id
  ), ranked as (select distinct on (uid) * from people order by uid, rank)
  select r.uid, pr.full_name, pr.avatar_url, r.role, r.source,
    case when private.can_manage_file(p_file) then u.email::text end
  from ranked r join public.profiles pr on pr.id = r.uid join auth.users u on u.id = r.uid
  order by r.rank, pr.full_name
$$;

create function public.workspace_people(p_workspace uuid) returns table (user_id uuid, full_name text, avatar_url text, role text, email text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, p.full_name, p.avatar_url, m.role,
    case when private.workspace_role(p_workspace) in ('owner','admin') then u.email::text end
  from public.workspace_members m join public.profiles p on p.id = m.user_id join auth.users u on u.id = m.user_id
  where m.workspace_id = p_workspace and private.workspace_role(p_workspace) is not null
  order by array_position(array['owner','admin','editor','viewer'], m.role), p.full_name
$$;

revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on function private.hash_token(text), private.valid_link(text) from public;
grant execute on function
  public.create_file(text, uuid, boolean), public.duplicate_file(uuid, text, uuid), public.my_files(), public.open_file(uuid),
  public.load_document(uuid), public.save_document(uuid, jsonb, text, uuid[], bigint), public.create_version(uuid, text, boolean),
  public.create_share_link(uuid, text, timestamptz), public.redeem_share_link(text), public.invite_to_file(uuid, text, text),
  public.invite_to_workspace(uuid, text, text), public.claim_invitations(), public.file_people(uuid), public.workspace_people(uuid)
to authenticated;
grant execute on function public.get_shared_file(text) to anon, authenticated;
grant execute on function public.shared_asset_paths(text) to service_role;
