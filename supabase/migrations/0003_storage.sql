-- 0003_storage.sql — encrypted attachments bucket + path policies
-- (docs/db-schema.md §0003)
--
-- Path: {conversation_id}/{message_id}/{random_name} — bytes đã encrypt
-- AES-256 client-side (fileKey nằm trong message ciphertext).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 52428800, null)  -- 50MB cap (free tier)
on conflict (id) do nothing;

-- conv_id = segment 1 của path; guard regex trước khi cast uuid.
-- Access: member của conv HOẶC parent-of-member (parent đọc file con gửi).

create policy att_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'attachments'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (
      is_conv_member(split_part(name, '/', 1)::uuid)
      or is_parent_of_member(split_part(name, '/', 1)::uuid)
    ));

create policy att_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and is_conv_member(split_part(name, '/', 1)::uuid));

create policy att_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'attachments'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (
      is_conv_member(split_part(name, '/', 1)::uuid)
      or is_parent_of_member(split_part(name, '/', 1)::uuid)
    ));
