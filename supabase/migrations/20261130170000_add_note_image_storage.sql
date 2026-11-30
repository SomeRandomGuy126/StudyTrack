-- Private image storage for rich-text notes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('note-images', 'note-images', false, 5242880, array['image/png','image/jpeg','image/gif','image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/png','image/jpeg','image/gif','image/webp'];

drop policy if exists "note_images_insert_own" on storage.objects;
create policy "note_images_insert_own"
on storage.objects for insert to authenticated
with check (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "note_images_select_own" on storage.objects;
create policy "note_images_select_own"
on storage.objects for select to authenticated
using (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "note_images_update_own" on storage.objects;
create policy "note_images_update_own"
on storage.objects for update to authenticated
using (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "note_images_delete_own" on storage.objects;
create policy "note_images_delete_own"
on storage.objects for delete to authenticated
using (bucket_id = 'note-images' and (storage.foldername(name))[1] = auth.uid()::text);
