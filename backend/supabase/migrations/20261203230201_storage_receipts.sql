-- Private `receipts` bucket (design.md 6.3).
-- Object paths are {user_id}/{uuid}.jpg. Uploaders manage their own folder;
-- people who share an expense can read its photos (and so create signed URLs).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760, array['image/jpeg', 'image/png', 'image/heic', 'image/webp'])
on conflict (id) do nothing;

create function private.can_read_receipt(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attachments a
    where a.storage_path = p_name
      and a.transaction_id is not null
      and private.is_party(a.transaction_id));
$$;

revoke execute on function private.can_read_receipt(text) from public;
grant execute on function private.can_read_receipt(text) to authenticated;

create policy "users upload receipts to their folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'receipts'
              and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "owners and parties read receipts" on storage.objects
  for select to authenticated
  using (bucket_id = 'receipts'
         and ((storage.foldername(name))[1] = (select auth.uid())::text
              or private.can_read_receipt(name)));

create policy "users replace receipts in their folder" on storage.objects
  for update to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "users delete receipts in their folder" on storage.objects
  for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
