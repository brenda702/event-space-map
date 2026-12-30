-- Access helpers, triggers, grants and Row Level Security.

-- ---------------------------------------------------------------- helpers
create function private.workspace_role(p_workspace uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.workspace_members m
  where m.workspace_id = p_workspace and m.user_id = (select auth.uid())
$$;

create function private.file_role(p_file uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when f.owner_id = (select auth.uid()) then 'owner'
    when f.access = 'workspace' and m.role in ('owner','admin') then 'owner'
    when f.deleted_at is not null then null
    when p.role = 'editor' or (f.access = 'workspace' and m.role = 'editor') then 'editor'
    when p.role = 'viewer' or (f.access = 'workspace' and m.role = 'viewer') then 'viewer'
  end
  from public.design_files f
  join public.projects pr on pr.id = f.project_id
  left join public.workspace_members m on m.workspace_id = pr.workspace_id and m.user_id = (select auth.uid())
  left join public.file_permissions p on p.file_id = f.id and p.user_id = (select auth.uid())
  where f.id = p_file
$$;

create function private.can_view_file(p_file uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.file_role(p_file) is not null, false)
$$;
create function private.can_edit_file(p_file uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.file_role(p_file) in ('owner','editor'), false)
$$;
create function private.can_manage_file(p_file uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.file_role(p_file) = 'owner', false)
$$;
create function private.page_file(p_page uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select file_id from public.design_pages where id = p_page
$$;

create function private.can_view_asset(p_asset uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assets a
    where a.id = p_asset and (
      a.uploaded_by = (select auth.uid())
      or (a.file_id is not null and private.can_view_file(a.file_id))
      or exists (
        select 1 from public.design_documents d
        join public.design_pages pg on pg.id = d.page_id
        where d.asset_ids @> array[a.id] and private.can_view_file(pg.file_id)
      )
    )
  )
$$;
create function private.can_view_asset_path(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select private.can_view_asset(a.id) from public.assets a where a.storage_path = p_path), false)
$$;

-- "prefix:<uuid>" or "<uuid>/rest" to uuid, null when malformed.
create function private.safe_uuid(p text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p::uuid end
$$;

create function private.shares_space_with(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members a join public.workspace_members b using (workspace_id)
    where a.user_id = (select auth.uid()) and b.user_id = p_user
  )
$$;

create function private.can_read_topic(p_topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case split_part(p_topic, ':', 1)
    when 'file' then private.can_view_file(private.safe_uuid(split_part(p_topic, ':', 2)))
    when 'doc' then private.can_view_file(private.page_file(private.safe_uuid(split_part(p_topic, ':', 2))))
    else false end
$$;
create function private.can_write_topic(p_topic text, p_extension text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case split_part(p_topic, ':', 1)
    when 'file' then private.can_view_file(private.safe_uuid(split_part(p_topic, ':', 2)))
    when 'doc' then p_extension = 'broadcast'
      and private.can_edit_file(private.page_file(private.safe_uuid(split_part(p_topic, ':', 2))))
    else false end
$$;

-- ---------------------------------------------------------------- triggers
create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger touch before update on public.profiles for each row execute function private.touch_updated_at();
create trigger touch before update on public.workspaces for each row execute function private.touch_updated_at();
create trigger touch before update on public.projects for each row execute function private.touch_updated_at();
create trigger touch before update on public.design_pages for each row execute function private.touch_updated_at();
create trigger touch before update on public.components for each row execute function private.touch_updated_at();
create trigger touch before update on public.design_styles for each row execute function private.touch_updated_at();

create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_name text; v_ws uuid;
begin
  v_name := left(coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
                          nullif(trim(new.raw_user_meta_data->>'name'), ''),
                          split_part(coalesce(new.email, 'User'), '@', 1)), 100);
  insert into public.profiles(id, full_name, avatar_url)
  values (new.id, v_name, case when new.raw_user_meta_data->>'avatar_url' like 'https://%' then new.raw_user_meta_data->>'avatar_url' end);
  insert into public.workspaces(name, owner_id, is_personal)
  values (v_name || '''s workspace', new.id, true) returning id into v_ws;
  insert into public.projects(workspace_id, owner_id, name, is_drafts) values (v_ws, new.id, 'Drafts', true);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();

create function private.add_workspace_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.workspace_members(workspace_id, user_id, role) values (new.id, new.owner_id, 'owner');
  return new;
end $$;
create trigger add_owner after insert on public.workspaces for each row execute function private.add_workspace_owner();

create function private.guard_workspace() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.owner_id <> old.owner_id or new.is_personal <> old.is_personal then
    raise exception 'Workspace ownership cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard before update on public.workspaces for each row execute function private.guard_workspace();

-- The owner row is fixed, and only the owner can hand out or remove admin.
create function private.guard_workspace_member() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_actor text;
begin
  if (select auth.uid()) is null or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  v_actor := private.workspace_role(coalesce(new.workspace_id, old.workspace_id));
  if tg_op <> 'INSERT' and old.role = 'owner' then
    raise exception 'The workspace owner cannot be changed or removed' using errcode = '42501';
  end if;
  if tg_op <> 'DELETE' and new.role = 'owner' then
    raise exception 'A workspace has one owner' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.user_id <> old.user_id or new.workspace_id <> old.workspace_id) then
    raise exception 'Only the role can be changed' using errcode = '42501';
  end if;
  if v_actor is distinct from 'owner'
     and not (tg_op = 'DELETE' and old.user_id = (select auth.uid()))
     and ((tg_op <> 'DELETE' and new.role = 'admin') or (tg_op <> 'INSERT' and old.role = 'admin')) then
    raise exception 'Only the workspace owner can manage administrators' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger guard before insert or update or delete on public.workspace_members
  for each row execute function private.guard_workspace_member();

create function private.guard_project() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.workspace_id <> old.workspace_id or new.owner_id <> old.owner_id or new.is_drafts <> old.is_drafts then
    raise exception 'That project setting cannot be changed' using errcode = '42501';
  end if;
  if old.is_drafts and (new.deleted_at is not null or new.archived_at is not null) then
    raise exception 'Drafts cannot be deleted or archived' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard before update on public.projects for each row execute function private.guard_project();

-- Trashing a project trashes its files; restoring brings back exactly those.
create function private.cascade_project_trash() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    update public.design_files set deleted_at = new.deleted_at where project_id = new.id and deleted_at is null;
  elsif new.deleted_at is null and old.deleted_at is not null then
    update public.design_files set deleted_at = null where project_id = new.id and deleted_at = old.deleted_at;
  end if;
  return null;
end $$;
create trigger cascade_trash after update of deleted_at on public.projects
  for each row execute function private.cascade_project_trash();

create function private.guard_file() returns trigger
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
  if (new.access, new.is_template, new.project_id) is distinct from (old.access, old.is_template, old.project_id)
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
create trigger guard before insert or update on public.design_files for each row execute function private.guard_file();

create function private.create_page_document() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.design_documents(page_id) values (new.id) on conflict (page_id) do nothing;
  return new;
end $$;
create trigger create_document after insert on public.design_pages for each row execute function private.create_page_document();

create function private.guard_page() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.file_id <> old.file_id then raise exception 'Pages cannot change file' using errcode = '42501'; end if;
  return new;
end $$;
create trigger guard before update on public.design_pages for each row execute function private.guard_page();

-- A document may only claim assets the person saving it can already see.
-- Without this, listing a guessed asset id would grant access to it.
create function private.filter_document_assets() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.page_id <> old.page_id then
    raise exception 'Documents cannot change page' using errcode = '42501';
  end if;
  if (select auth.uid()) is null then return new; end if;
  new.asset_ids := coalesce((
    select array_agg(distinct x) from unnest(new.asset_ids) x
    where (tg_op = 'UPDATE' and x = any(old.asset_ids)) or private.can_view_asset(x)
  ), '{}');
  return new;
end $$;
create trigger filter_assets before insert or update of asset_ids, page_id on public.design_documents
  for each row execute function private.filter_document_assets();

create function private.guard_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_parent public.comments;
begin
  if tg_op = 'INSERT' then
    if private.page_file(new.page_id) is distinct from new.file_id then
      raise exception 'That page is not in this file' using errcode = '22023';
    end if;
    if new.parent_id is not null then
      select * into v_parent from public.comments where id = new.parent_id;
      if v_parent.file_id is distinct from new.file_id or v_parent.parent_id is not null then
        raise exception 'Replies must belong to a thread in this file' using errcode = '22023';
      end if;
    end if;
    return new;
  end if;
  if (new.file_id, new.page_id, new.user_id, new.created_at) is distinct from (old.file_id, old.page_id, old.user_id, old.created_at)
     or new.parent_id is distinct from old.parent_id
     or (new.content is distinct from old.content and old.user_id <> (select auth.uid())) then
    raise exception 'Only the author can edit a comment' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard before insert or update on public.comments for each row execute function private.guard_comment();

-- ---------------------------------------------------------------- grants
revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema private from public;
grant usage on schema private to authenticated;
grant execute on function
  private.workspace_role(uuid), private.file_role(uuid), private.can_view_file(uuid), private.can_edit_file(uuid),
  private.can_manage_file(uuid), private.page_file(uuid), private.can_view_asset(uuid), private.can_view_asset_path(text),
  private.safe_uuid(text), private.shares_space_with(uuid),
  private.can_read_topic(text), private.can_write_topic(text, text)
to authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;

grant select on public.profiles, public.workspaces, public.workspace_members, public.projects, public.design_files,
  public.design_pages, public.design_documents, public.file_permissions, public.invitations, public.comments,
  public.assets, public.components, public.design_styles, public.favourites, public.recent_files, public.file_versions
  to authenticated;
-- The token hash never leaves the database.
grant select (id, file_id, role, created_by, created_at, expires_at, revoked_at) on public.share_links to authenticated;
grant update (revoked_at) on public.share_links to authenticated;
grant update (full_name, avatar_url) on public.profiles to authenticated;
grant insert (name, owner_id), update (name), delete on public.workspaces to authenticated;
grant update (role), delete on public.workspace_members to authenticated;
grant insert (workspace_id, owner_id, name, description), update (name, description, archived_at, deleted_at, thumbnail_url), delete on public.projects to authenticated;
grant update (name, thumbnail_url, access, is_template, project_id, archived_at, deleted_at, updated_at), delete on public.design_files to authenticated;
grant insert, update, delete on public.design_pages to authenticated;
grant update (canvas_data, document_state, asset_ids, revision, updated_at) on public.design_documents to authenticated;
grant update (role), delete on public.file_permissions to authenticated;
grant delete on public.invitations to authenticated;
grant insert, update (content, resolved, position_x, position_y), delete on public.comments to authenticated;
grant delete on public.assets to authenticated;
grant insert, update, delete on public.components, public.design_styles to authenticated;
grant update (version_name), delete on public.file_versions to authenticated;
grant insert, delete on public.favourites to authenticated;
grant insert, update, delete on public.recent_files to authenticated;
grant all on all tables in schema public to service_role;

-- ---------------------------------------------------------------- policies
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.projects enable row level security;
alter table public.design_files enable row level security;
alter table public.design_pages enable row level security;
alter table public.design_documents enable row level security;
alter table public.file_permissions enable row level security;
alter table public.share_links enable row level security;
alter table public.invitations enable row level security;
alter table public.comments enable row level security;
alter table public.assets enable row level security;
alter table public.components enable row level security;
alter table public.design_styles enable row level security;
alter table public.file_versions enable row level security;
alter table public.favourites enable row level security;
alter table public.recent_files enable row level security;

create policy "read own and teammates" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.shares_space_with(id));
create policy "update own" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "members read" on public.workspaces for select to authenticated
  using (owner_id = (select auth.uid()) or private.workspace_role(id) is not null);
create policy "create own" on public.workspaces for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "admins update" on public.workspaces for update to authenticated
  using (private.workspace_role(id) in ('owner','admin'));
create policy "owner deletes" on public.workspaces for delete to authenticated
  using (owner_id = (select auth.uid()) and not is_personal);

create policy "members read" on public.workspace_members for select to authenticated
  using (user_id = (select auth.uid()) or private.workspace_role(workspace_id) is not null);
create policy "admins update" on public.workspace_members for update to authenticated
  using (private.workspace_role(workspace_id) in ('owner','admin'));
create policy "admins remove or self leaves" on public.workspace_members for delete to authenticated
  using (user_id = (select auth.uid()) or private.workspace_role(workspace_id) in ('owner','admin'));

create policy "members read" on public.projects for select to authenticated
  using (owner_id = (select auth.uid()) or (not is_drafts and private.workspace_role(workspace_id) is not null));
create policy "editors create" on public.projects for insert to authenticated
  with check (owner_id = (select auth.uid()) and private.workspace_role(workspace_id) in ('owner','admin','editor'));
create policy "owner or admins update" on public.projects for update to authenticated
  using ((owner_id = (select auth.uid()) and private.workspace_role(workspace_id) in ('owner','admin','editor'))
         or (not is_drafts and private.workspace_role(workspace_id) in ('owner','admin')));
create policy "owner or admins delete" on public.projects for delete to authenticated
  using (not is_drafts and deleted_at is not null and private.workspace_role(workspace_id) in ('owner','admin'));

create policy "viewers read" on public.design_files for select to authenticated
  using (owner_id = (select auth.uid()) or private.can_view_file(id));
create policy "editors update" on public.design_files for update to authenticated
  using (private.can_edit_file(id));
create policy "owners delete from trash" on public.design_files for delete to authenticated
  using (deleted_at is not null and private.can_manage_file(id));

create policy "viewers read" on public.design_pages for select to authenticated using (private.can_view_file(file_id));
create policy "editors insert" on public.design_pages for insert to authenticated with check (private.can_edit_file(file_id));
create policy "editors update" on public.design_pages for update to authenticated using (private.can_edit_file(file_id));
create policy "editors delete" on public.design_pages for delete to authenticated using (private.can_edit_file(file_id));

create policy "viewers read" on public.design_documents for select to authenticated
  using (private.can_view_file(private.page_file(page_id)));
create policy "editors update" on public.design_documents for update to authenticated
  using (private.can_edit_file(private.page_file(page_id)));

create policy "members read" on public.file_permissions for select to authenticated
  using (user_id = (select auth.uid()) or private.can_view_file(file_id));
create policy "owners update" on public.file_permissions for update to authenticated using (private.can_manage_file(file_id));
create policy "owners remove or self leaves" on public.file_permissions for delete to authenticated
  using (user_id = (select auth.uid()) or private.can_manage_file(file_id));

create policy "owners read" on public.share_links for select to authenticated using (private.can_manage_file(file_id));
create policy "owners revoke" on public.share_links for update to authenticated using (private.can_manage_file(file_id));

create policy "managers read" on public.invitations for select to authenticated
  using ((file_id is not null and private.can_manage_file(file_id))
         or (workspace_id is not null and private.workspace_role(workspace_id) in ('owner','admin')));
create policy "managers cancel" on public.invitations for delete to authenticated
  using ((file_id is not null and private.can_manage_file(file_id))
         or (workspace_id is not null and private.workspace_role(workspace_id) in ('owner','admin')));

create policy "viewers read" on public.comments for select to authenticated using (private.can_view_file(file_id));
create policy "viewers comment" on public.comments for insert to authenticated
  with check (user_id = (select auth.uid()) and private.can_view_file(file_id));
create policy "author or editors update" on public.comments for update to authenticated
  using ((user_id = (select auth.uid()) and private.can_view_file(file_id)) or private.can_edit_file(file_id));
create policy "author or owner delete" on public.comments for delete to authenticated
  using ((user_id = (select auth.uid()) and private.can_view_file(file_id)) or private.can_manage_file(file_id));

create policy "viewers read" on public.assets for select to authenticated using (private.can_view_asset(id));
create policy "uploader deletes" on public.assets for delete to authenticated using (uploaded_by = (select auth.uid()));

create policy "viewers read" on public.components for select to authenticated using (private.can_view_file(file_id));
create policy "editors insert" on public.components for insert to authenticated with check (private.can_edit_file(file_id));
create policy "editors update" on public.components for update to authenticated
  using (private.can_edit_file(file_id)) with check (private.can_edit_file(file_id));
create policy "editors delete" on public.components for delete to authenticated using (private.can_edit_file(file_id));

create policy "viewers read" on public.design_styles for select to authenticated using (private.can_view_file(file_id));
create policy "editors insert" on public.design_styles for insert to authenticated with check (private.can_edit_file(file_id));
create policy "editors update" on public.design_styles for update to authenticated
  using (private.can_edit_file(file_id)) with check (private.can_edit_file(file_id));
create policy "editors delete" on public.design_styles for delete to authenticated using (private.can_edit_file(file_id));

create policy "viewers read" on public.file_versions for select to authenticated using (private.can_view_file(file_id));
create policy "editors rename" on public.file_versions for update to authenticated using (private.can_edit_file(file_id));
create policy "owners delete" on public.file_versions for delete to authenticated using (private.can_manage_file(file_id));

create policy "own favourites read" on public.favourites for select to authenticated using (user_id = (select auth.uid()));
create policy "own favourites add" on public.favourites for insert to authenticated
  with check (user_id = (select auth.uid()) and private.can_view_file(file_id));
create policy "own favourites remove" on public.favourites for delete to authenticated using (user_id = (select auth.uid()));

create policy "own recents read" on public.recent_files for select to authenticated using (user_id = (select auth.uid()));
create policy "own recents add" on public.recent_files for insert to authenticated
  with check (user_id = (select auth.uid()) and private.can_view_file(file_id));
create policy "own recents update" on public.recent_files for update to authenticated using (user_id = (select auth.uid()));
create policy "own recents remove" on public.recent_files for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- realtime
-- file:<file id>  presence, cursors and change notices: anyone who can view.
-- doc:<page id>   document updates: viewers listen, only editors send.
create policy "gridwell topics read" on realtime.messages for select to authenticated
  using (extension in ('broadcast','presence') and private.can_read_topic((select realtime.topic())));
create policy "gridwell topics write" on realtime.messages for insert to authenticated
  with check (extension in ('broadcast','presence') and private.can_write_topic((select realtime.topic()), extension));
