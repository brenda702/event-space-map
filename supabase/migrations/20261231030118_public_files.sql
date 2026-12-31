-- Files an owner opens to everyone, read-only and without an account.
alter table public.design_files add column is_public boolean not null default false;
grant update (is_public) on public.design_files to authenticated;

-- Sign-up is open, so the home page lists public files from one chosen
-- workspace only. Set it once from the SQL editor (see the README).
create table private.site (
  only_row boolean primary key default true check (only_row),
  home_workspace uuid references public.workspaces(id) on delete set null
);
insert into private.site default values;
revoke all on private.site from public, anon, authenticated;

create or replace function private.guard_file() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_project public.projects;
begin
  if tg_op = 'INSERT' then
    select * into v_project from public.projects where id = new.project_id;
    if v_project.is_drafts then new.access := 'restricted'; end if;
    return new;
  end if;
  if (select auth.uid()) is null or pg_trigger_depth() > 1 then return new; end if;
  if new.owner_id <> old.owner_id then
    raise exception 'File ownership cannot be changed' using errcode = '42501';
  end if;
  if (new.access, new.is_template, new.project_id, new.is_public) is distinct from (old.access, old.is_template, old.project_id, old.is_public)
     or new.deleted_at is distinct from old.deleted_at or new.archived_at is distinct from old.archived_at then
    if not private.can_manage_file(old.id) then
      raise exception 'Only a file owner can do that' using errcode = '42501';
    end if;
  end if;
  if new.project_id <> old.project_id then
    select * into v_project from public.projects where id = new.project_id;
    if coalesce(private.workspace_role(v_project.workspace_id), '') not in ('owner','admin','editor')
       or (v_project.is_drafts and v_project.owner_id <> (select auth.uid())) then
      raise exception 'You cannot move files into that project' using errcode = '42501';
    end if;
    if v_project.is_drafts then new.access := 'restricted';
    elsif (select is_drafts from public.projects where id = old.project_id) then new.access := 'workspace';
    end if;
  end if;
  return new;
end $$;

-- A public file's own id works as a view link. It has no token hash.
create or replace function private.valid_link(p_token text) returns public.share_links
language sql stable security definer set search_path = '' as $$
  select l from public.share_links l join public.design_files f on f.id = l.file_id
  where l.token_hash = private.hash_token(p_token) and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now()) and f.deleted_at is null
  union all
  select jsonb_populate_record(null::public.share_links, jsonb_build_object('id', f.id, 'file_id', f.id, 'role', 'viewer'))
  from public.design_files f where f.id = private.safe_uuid(p_token) and f.is_public and f.deleted_at is null
  limit 1
$$;

-- Opening a public file while signed in must not leave lasting access behind,
-- so it returns null and the app shows the read-only view.
create or replace function public.redeem_share_link(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_link public.share_links; v_role text;
begin
  if (select auth.uid()) is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  v_link := private.valid_link(p_token);
  if v_link.id is null then raise exception 'This link is no longer valid' using errcode = 'P0002'; end if;
  v_role := private.file_role(v_link.file_id);
  if v_link.token_hash is null then
    return case when v_role is not null then v_link.file_id end;
  end if;
  if v_role is null then
    insert into public.file_permissions(file_id, user_id, role) values (v_link.file_id, (select auth.uid()), v_link.role)
    on conflict (file_id, user_id) do nothing;
  elsif v_role = 'viewer' and v_link.role = 'editor' then
    insert into public.file_permissions(file_id, user_id, role) values (v_link.file_id, (select auth.uid()), 'editor')
    on conflict (file_id, user_id) do update set role = 'editor';
  end if;
  return v_link.file_id;
end $$;

create function public.public_files() returns table (id uuid, name text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select f.id, f.name, f.updated_at from private.site s
  join public.projects p on p.workspace_id = s.home_workspace
  join public.design_files f on f.project_id = p.id
  where f.is_public and f.deleted_at is null and f.archived_at is null
  order by f.updated_at desc limit 100
$$;
revoke execute on function public.public_files() from public, anon, authenticated;
grant execute on function public.public_files() to anon, authenticated;

create or replace function public.open_file(p_file uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_role text := private.file_role(p_file); v_out jsonb;
begin
  if v_role is null then raise exception 'File not found' using errcode = 'P0002'; end if;
  insert into public.recent_files(user_id, file_id) values ((select auth.uid()), p_file)
    on conflict (user_id, file_id) do update set opened_at = now();
  select jsonb_build_object('id', f.id, 'name', f.name, 'role', v_role, 'access', f.access, 'is_public', f.is_public, 'owner_id', f.owner_id,
    'project_id', f.project_id, 'project_name', p.name, 'is_drafts', p.is_drafts, 'workspace_id', p.workspace_id, 'workspace_name', w.name,
    'deleted_at', f.deleted_at, 'thumbnail_url', f.thumbnail_url,
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'sort_order', g.sort_order) order by g.sort_order, g.created_at), '[]')
              from public.design_pages g where g.file_id = f.id))
  into v_out from public.design_files f join public.projects p on p.id = f.project_id
  join public.workspaces w on w.id = p.workspace_id where f.id = p_file;
  return v_out;
end $$;
