-- Cassey 003: private headshot storage. Run after 002-security.sql.
-- The bucket is private: pictures are shown through short-lived signed links only.
-- Staff may view, upload and replace headshots. Only the 'delete' permission removes them. Signed-out visitors get nothing.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('headshots', 'headshots', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists cassey_headshots_read   on storage.objects;
drop policy if exists cassey_headshots_insert on storage.objects;
drop policy if exists cassey_headshots_update on storage.objects;
drop policy if exists cassey_headshots_delete on storage.objects;

create policy cassey_headshots_read on storage.objects for select to authenticated
  using (bucket_id = 'headshots' and (select public.is_staff()));

create policy cassey_headshots_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'headshots' and (select public.is_staff()));

create policy cassey_headshots_update on storage.objects for update to authenticated
  using (bucket_id = 'headshots' and (select public.is_staff()))
  with check (bucket_id = 'headshots' and (select public.is_staff()));

create policy cassey_headshots_delete on storage.objects for delete to authenticated
  using (bucket_id = 'headshots' and (select public.has_perm('delete')));
