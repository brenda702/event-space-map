-- Tables, indexes and constraints.
create schema if not exists private;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '' check (char_length(full_name) <= 120),
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 120),
  owner_id uuid not null references auth.users(id) on delete cascade,
  is_personal boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index workspaces_owner_idx on public.workspaces(owner_id);
create unique index workspaces_one_personal on public.workspaces(owner_id) where is_personal;

create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','editor','viewer')),
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members(user_id);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 2000),
  thumbnail_url text,
  is_drafts boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index projects_workspace_idx on public.projects(workspace_id);
create index projects_owner_idx on public.projects(owner_id);
create unique index projects_one_drafts on public.projects(workspace_id) where is_drafts;

create table public.design_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 200),
  thumbnail_url text,
  access text not null default 'workspace' check (access in ('workspace','restricted')),
  is_template boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index design_files_project_idx on public.design_files(project_id);
create index design_files_owner_idx on public.design_files(owner_id);
create index design_files_updated_idx on public.design_files(updated_at desc);

create table public.design_pages (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.design_files(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 200),
  sort_order double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index design_pages_file_idx on public.design_pages(file_id, sort_order);

create table public.design_documents (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null unique references public.design_pages(id) on delete cascade,
  canvas_data jsonb not null default '{"version":1,"nodes":[]}'::jsonb,
  document_state bytea,
  asset_ids uuid[] not null default '{}',
  revision bigint not null default 0,
  updated_at timestamptz not null default now(),
  constraint document_state_size check (document_state is null or octet_length(document_state) <= 26214400)
);
create index design_documents_assets_idx on public.design_documents using gin (asset_ids);

create table public.file_permissions (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.design_files(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('editor','viewer')),
  created_at timestamptz not null default now(),
  unique (file_id, user_id)
);
create index file_permissions_user_idx on public.file_permissions(user_id);

create table public.share_links (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.design_files(id) on delete cascade,
  token_hash text not null unique,
  role text not null check (role in ('editor','viewer')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz
);
create index share_links_file_idx on public.share_links(file_id);
create index share_links_created_by_idx on public.share_links(created_by);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  file_id uuid references public.design_files(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  email text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null check (role in ('admin','editor','viewer')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((file_id is null) <> (workspace_id is null)),
  check (workspace_id is not null or role <> 'admin')
);
create unique index invitations_file_email on public.invitations(file_id, email) where file_id is not null;
create unique index invitations_workspace_email on public.invitations(workspace_id, email) where workspace_id is not null;
create index invitations_email_idx on public.invitations(email);
create index invitations_invited_by_idx on public.invitations(invited_by);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.design_files(id) on delete cascade,
  page_id uuid not null references public.design_pages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  parent_id uuid references public.comments(id) on delete cascade,
  content text not null check (char_length(trim(content)) between 1 and 4000),
  position_x double precision not null default 0,
  position_y double precision not null default 0,
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);
create index comments_file_idx on public.comments(file_id, created_at);
create index comments_page_idx on public.comments(page_id);
create index comments_parent_idx on public.comments(parent_id);
create index comments_user_idx on public.comments(user_id);

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  file_id uuid references public.design_files(id) on delete set null,
  uploaded_by uuid references auth.users(id) on delete set null,
  file_name text not null check (char_length(file_name) <= 300),
  storage_path text not null unique,
  file_type text not null,
  file_size bigint not null check (file_size >= 0),
  created_at timestamptz not null default now()
);
create index assets_workspace_idx on public.assets(workspace_id, created_at desc);
create index assets_file_idx on public.assets(file_id);
create index assets_uploaded_by_idx on public.assets(uploaded_by);

-- "key" is the stable identifier that instances and layers refer to. It
-- survives file duplication, so copies resolve against their own rows.
create table public.components (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.design_files(id) on delete cascade,
  key text not null check (char_length(key) <= 64),
  set_key text check (char_length(set_key) <= 64),
  variant_props jsonb not null default '{}'::jsonb,
  name text not null check (char_length(name) <= 200),
  component_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (file_id, key)
);

create table public.design_styles (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.design_files(id) on delete cascade,
  key text not null check (char_length(key) <= 64),
  kind text not null check (kind in ('color','text','effect','number')),
  name text not null check (char_length(trim(name)) between 1 and 200),
  value jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (file_id, key)
);

create table public.file_versions (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.design_files(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  version_name text check (char_length(version_name) <= 200),
  is_automatic boolean not null default false,
  snapshot_data jsonb not null,
  created_at timestamptz not null default now()
);
create index file_versions_file_idx on public.file_versions(file_id, created_at desc);
create index file_versions_created_by_idx on public.file_versions(created_by);

create table public.favourites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_id uuid not null references public.design_files(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, file_id)
);
create index favourites_file_idx on public.favourites(file_id);

create table public.recent_files (
  user_id uuid not null references auth.users(id) on delete cascade,
  file_id uuid not null references public.design_files(id) on delete cascade,
  opened_at timestamptz not null default now(),
  primary key (user_id, file_id)
);
create index recent_files_file_idx on public.recent_files(file_id);
