-- 0036_avatar_storage.sql — storage policies cho avatar ảnh (Wave 4 / D7)
--
-- Context (quyết định thiết kế đã log tasklog #33): avatar ảnh = profile
-- metadata — plaintext upload vào bucket PRIVATE 'attachments', path
-- `avatars/{user_id}/{timestamp}.jpg`, chỉ PATH lưu vào profiles.avatar_url.
-- att_* policies của 0003 yêu cầu segment-1 là conv UUID (regex) → path
-- 'avatars/...' bị chặn → cần 3 policy riêng theo prefix (permissive
-- policies = OR với att_*).
--
-- Truy cập:
--  - insert/delete: CHỈ chủ sở hữu (segment-2 = auth.uid()).
--  - select: mọi authenticated — app invite-only (user ngoài app không có
--    tài khoản → không download được). Tradeoff đơn giản hoá; chặt hơn nữa
--    (whitelist contact/family trong SQL theo từng avatar) = follow-up nếu
--    chủ dự án muốn.

drop policy if exists avatar_insert on storage.objects;
create policy avatar_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and split_part(name, '/', 1) = 'avatars'
    and split_part(name, '/', 2) = auth.uid()::text
  );

drop policy if exists avatar_select on storage.objects;
create policy avatar_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'attachments'
    and split_part(name, '/', 1) = 'avatars'
  );

drop policy if exists avatar_delete on storage.objects;
create policy avatar_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'attachments'
    and split_part(name, '/', 1) = 'avatars'
    and split_part(name, '/', 2) = auth.uid()::text
  );
