-- 0042_presence_scope.sql — M12: realtime.messages policies cho scoped presence
--
-- Trước: 1 channel presence:global → mọi authenticated user nhận presence
-- event của MỌI user khác (kể cả stranger — privacy leak; audit M12).
-- Sau: presence scoped theo quan hệ, mỗi quan hệ 1 channel (private:true):
--   presence:dm:{uidLo}:{uidHi}  DM pair — uid sort theo dm_key của
--                                get_or_create_dm (least||':'||greatest).
--                                Join/send chỉ khi auth.uid() là 1 trong 2.
--   presence:conv:{convId}       group conv — chỉ member (is_conv_member),
--                                join khi conv đang mở (ChatHeader/info).
--   presence:fam:{familyId}      family — chỉ member (is_family_member),
--                                parent xem con online trên /family.
--
-- extension = 'presence' (track/state). Không check conv tồn tại cho dm pair:
-- channel fake pair chỉ chứa chính attacker (peer không bao giờ join) →
-- không leak gì; membership check chỉ cần auth.uid() ∈ pair.
--
-- GIỮ realtime_presence_select/insert của presence:global (0004): rollback
-- path cho client cũ chưa update (SW cache) — global channel giờ rỗng track
-- nên không còn leak dù policy còn.

create policy realtime_presence_dm_select on realtime.messages
  for select to authenticated
  using (
    extension = 'presence'
    and (select realtime.topic()) like 'presence:dm:%'
    and split_part((select realtime.topic()), ':', 3)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part((select realtime.topic()), ':', 4)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and auth.uid() in (
      split_part((select realtime.topic()), ':', 3)::uuid,
      split_part((select realtime.topic()), ':', 4)::uuid));

create policy realtime_presence_dm_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'presence'
    and (select realtime.topic()) like 'presence:dm:%'
    and split_part((select realtime.topic()), ':', 3)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part((select realtime.topic()), ':', 4)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and auth.uid() in (
      split_part((select realtime.topic()), ':', 3)::uuid,
      split_part((select realtime.topic()), ':', 4)::uuid));

create policy realtime_presence_conv_select on realtime.messages
  for select to authenticated
  using (
    extension = 'presence'
    and (select realtime.topic()) like 'presence:conv:%'
    and split_part((select realtime.topic()), ':', 3)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and is_conv_member(split_part((select realtime.topic()), ':', 3)::uuid));

create policy realtime_presence_conv_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'presence'
    and (select realtime.topic()) like 'presence:conv:%'
    and split_part((select realtime.topic()), ':', 3)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and is_conv_member(split_part((select realtime.topic()), ':', 3)::uuid));

create policy realtime_presence_fam_select on realtime.messages
  for select to authenticated
  using (
    extension = 'presence'
    and (select realtime.topic()) like 'presence:fam:%'
    and split_part((select realtime.topic()), ':', 3)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and is_family_member(split_part((select realtime.topic()), ':', 3)::uuid));

create policy realtime_presence_fam_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'presence'
    and (select realtime.topic()) like 'presence:fam:%'
    and split_part((select realtime.topic()), ':', 3)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and is_family_member(split_part((select realtime.topic()), ':', 3)::uuid));

-- Smoke checks (sau khi apply, chạy với JWT user):
--   select realtime.topic() → 'presence:dm:{uidA}:{uidB}' (A/B = members):
--     uid ∈ pair → select+insert OK; uid ngoài pair → denied.
--   'presence:conv:{convId}': member OK, non-member denied (is_conv_member).
--   'presence:fam:{familyId}': member OK, non-member denied (is_family_member).
-- Client verify: presence:global không còn được client join (code đã bỏ).
