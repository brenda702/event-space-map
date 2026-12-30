-- Buckets. Size and type limits are enforced by the storage server.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('assets', 'assets', false, 20971520, array['image/png','image/jpeg','image/webp','image/gif','image/svg+xml']),
  ('thumbnails', 'thumbnails', false, 1048576, array['image/webp','image/png','image/jpeg']),
  ('avatars', 'avatars', true, 2097152, array['image/webp','image/png','image/jpeg'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- assets/<file id>/<uuid>.<ext>. The assets row is written by the
-- finalize-upload edge function after it has checked the file's contents.
create policy "assets read" on storage.objects for select to authenticated
  using (bucket_id = 'assets' and (private.can_view_asset_path(name) or owner_id = (select auth.uid())::text));
create policy "assets upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'assets' and private.can_edit_file(private.safe_uuid(split_part(name, '/', 1))));
create policy "assets delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'assets' and owner_id = (select auth.uid())::text);

-- thumbnails/<file id>.webp
create policy "thumbnails read" on storage.objects for select to authenticated
  using (bucket_id = 'thumbnails' and private.can_view_file(private.safe_uuid(split_part(name, '.', 1))));
create policy "thumbnails insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'thumbnails' and private.can_edit_file(private.safe_uuid(split_part(name, '.', 1))));
create policy "thumbnails update" on storage.objects for update to authenticated
  using (bucket_id = 'thumbnails' and private.can_edit_file(private.safe_uuid(split_part(name, '.', 1))));
create policy "thumbnails delete" on storage.objects for delete to authenticated
  using (bucket_id = 'thumbnails' and private.can_edit_file(private.safe_uuid(split_part(name, '.', 1))));

-- avatars/<user id>/<uuid>.webp
create policy "avatars read own" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy "avatars insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy "avatars delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = (select auth.uid())::text);
