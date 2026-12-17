-- 0053_rls_performance_indexes.sql — W3-PERF-D: RLS initplans + audit FK indexes
-- Final-state base: 0052. Chi wrap cac call auth.uid() doc lap row trong policy;
-- khong doi helper, grants, roles, policy semantics hay service-role paths.
-- KHONG apply tu lane len remote. Coordinator chay scripts/qa/w3d-rls-explain.sql
-- truoc/sau tren local/staging, roi advisors performance.

-- ============ 1. Indexes cho 12 FK tu audit ==================================
-- contact_requests.conversation_id da co leftmost coverage boi
-- contact_requests_conv_pair_latest_idx (0046) va
-- contact_requests_conv_status_requested_idx (0052), khong tao index don trung lap.
-- Composite conv+status cung da duoc 0052 tao dung cho query that.
create index if not exists approved_contacts_approved_by_idx
  on public.approved_contacts (approved_by);
create index if not exists contact_requests_decided_by_idx
  on public.contact_requests (decided_by);
create index if not exists child_controls_updated_by_idx
  on public.child_controls (updated_by);
create index if not exists key_reset_requests_approver_idx
  on public.key_reset_requests (approver_id);
create index if not exists pinned_messages_message_idx
  on public.pinned_messages (message_id);
create index if not exists pinned_messages_pinned_by_idx
  on public.pinned_messages (pinned_by);
create index if not exists family_invites_inviter_idx
  on public.family_invites (inviter_id);
create index if not exists game_sessions_created_by_idx
  on public.game_sessions (created_by);
create index if not exists game_sessions_winner_idx
  on public.game_sessions (winner_id);
create index if not exists game_moves_player_idx
  on public.game_moves (player_id);
create index if not exists user_reports_target_idx
  on public.user_reports (target_id);

-- Khong drop bat ky unused index nao: can workload dai hon truoc khi quyet dinh.

-- ============ 2. Core policies: auth.uid() -> (select auth.uid()) =============

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated
  with check (id = (select auth.uid()));

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists conv_insert on public.conversations;
create policy conv_insert on public.conversations
  for insert to authenticated
  with check (created_by = (select auth.uid()));

drop policy if exists conv_update on public.conversations;
create policy conv_update on public.conversations
  for update to authenticated
  using (
    is_conv_member(id) and (
      type = 'dm'
      or exists (select 1 from conversation_members me
                 where me.conversation_id = conversations.id
                   and me.user_id = (select auth.uid())
                   and me.role = 'admin')
    ));

-- Giu nguyen final-state 0052: creator/admin role guard va consent gates.
drop policy if exists cm_insert on public.conversation_members;
create policy cm_insert on public.conversation_members
  for insert to authenticated
  with check (
    (
      user_id = (select auth.uid()) and is_conv_creator(conversation_id)
    ) or (
      (is_conv_member(conversation_id) or is_conv_creator(conversation_id))
      and (role = 'member' or is_conv_creator(conversation_id))
      and (
        same_family((select auth.uid()), user_id)
        or (not rls.is_child(user_id) and not is_child((select auth.uid())))
        or (is_child((select auth.uid())) and is_approved_contact((select auth.uid()), user_id))
        or (rls.is_child(user_id) and is_approved_contact(user_id, (select auth.uid())))
      )
    )
  );

drop policy if exists cm_delete on public.conversation_members;
create policy cm_delete on public.conversation_members
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    or exists (select 1 from conversation_members me
               where me.conversation_id = conversation_members.conversation_id
                 and me.user_id = (select auth.uid())
                 and me.role = 'admin'));

drop policy if exists cmk_select on public.conversation_member_keys;
create policy cmk_select on public.conversation_member_keys
  for select to authenticated
  using (audience_id = (select auth.uid()));

-- Owner được đọc toàn bộ wrapped rows của chính mình để chứng minh rotation
-- conflict. Wrapped ciphertext cho audience khác vẫn không thể unwrap nếu
-- không có private key của họ; self/audience policy bên trên không bị nới.
drop policy if exists cmk_select_owner on public.conversation_member_keys;
create policy cmk_select_owner on public.conversation_member_keys
  for select to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists cmk_insert on public.conversation_member_keys;
create policy cmk_insert on public.conversation_member_keys
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists cmk_update on public.conversation_member_keys;
create policy cmk_update on public.conversation_member_keys
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists cmk_delete on public.conversation_member_keys;
create policy cmk_delete on public.conversation_member_keys
  for delete to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists msg_insert on public.messages;
create policy msg_insert on public.messages
  for insert to authenticated
  with check (
    is_conv_member(conversation_id)
    and sender_id = (select auth.uid())
    and not is_quiet_blocked((select auth.uid()))
    and not is_blocked_in_dm(conversation_id, (select auth.uid()))
    and not is_conv_approval_pending(conversation_id));

drop policy if exists msg_update on public.messages;
create policy msg_update on public.messages
  for update to authenticated
  using (sender_id = (select auth.uid()))
  with check (sender_id = (select auth.uid()));

drop policy if exists mr_insert on public.message_reactions;
create policy mr_insert on public.message_reactions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and is_conv_member(conv_id));

drop policy if exists mr_delete on public.message_reactions;
create policy mr_delete on public.message_reactions
  for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists cl_insert on public.call_logs;
create policy cl_insert on public.call_logs
  for insert to authenticated
  with check (
    caller_id = (select auth.uid())
    and callee_id <> caller_id
    and status = 'ringing'
    and is_conv_member(conversation_id)
    and not is_conv_approval_pending(conversation_id)
    and calls_allowed((select auth.uid()))
    and calls_allowed(callee_id)
    and exists (
      select 1
      from public.conversations c
      where c.id = public.call_logs.conversation_id
        and c.type = 'dm'
        and (select count(*)
             from public.conversation_members cm
             where cm.conversation_id = c.id) = 2
        and exists (
          select 1 from public.conversation_members cm
          where cm.conversation_id = c.id
            and cm.user_id = public.call_logs.caller_id)
        and exists (
          select 1 from public.conversation_members cm
          where cm.conversation_id = c.id
            and cm.user_id = public.call_logs.callee_id)
    )
  );

drop policy if exists cl_update on public.call_logs;
create policy cl_update on public.call_logs
  for update to authenticated
  using (caller_id = (select auth.uid()) or callee_id = (select auth.uid()))
  with check (caller_id = (select auth.uid()) or callee_id = (select auth.uid()));

drop policy if exists ps_select on public.push_subscriptions;
create policy ps_select on public.push_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists ps_insert on public.push_subscriptions;
create policy ps_insert on public.push_subscriptions
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists ps_update on public.push_subscriptions;
create policy ps_update on public.push_subscriptions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists ps_delete on public.push_subscriptions;
create policy ps_delete on public.push_subscriptions
  for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists nt_select on public.notify_tokens;
create policy nt_select on public.notify_tokens
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists nt_insert on public.notify_tokens;
create policy nt_insert on public.notify_tokens
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists nt_update on public.notify_tokens;
create policy nt_update on public.notify_tokens
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists nt_delete on public.notify_tokens;
create policy nt_delete on public.notify_tokens
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- ============ 3. Family, recovery, privacy va usage ===========================

drop policy if exists ac_select on public.approved_contacts;
create policy ac_select on public.approved_contacts
  for select to authenticated
  using (child_id = (select auth.uid())
         or is_parent_of((select auth.uid()), child_id));

drop policy if exists ac_insert on public.approved_contacts;
create policy ac_insert on public.approved_contacts
  for insert to authenticated
  with check (is_parent_of((select auth.uid()), child_id));

drop policy if exists ac_delete on public.approved_contacts;
create policy ac_delete on public.approved_contacts
  for delete to authenticated
  using (is_parent_of((select auth.uid()), child_id));

drop policy if exists cr_select on public.contact_requests;
create policy cr_select on public.contact_requests
  for select to authenticated
  using (child_id = (select auth.uid())
         or contact_id = (select auth.uid())
         or is_parent_of((select auth.uid()), child_id));

drop policy if exists cc_select on public.child_controls;
create policy cc_select on public.child_controls
  for select to authenticated
  using (child_id = (select auth.uid())
         or is_parent_of((select auth.uid()), child_id));

drop policy if exists cc_insert on public.child_controls;
create policy cc_insert on public.child_controls
  for insert to authenticated
  with check (is_parent_of((select auth.uid()), child_id));

drop policy if exists cc_update on public.child_controls;
create policy cc_update on public.child_controls
  for update to authenticated
  using (is_parent_of((select auth.uid()), child_id))
  with check (is_parent_of((select auth.uid()), child_id));

drop policy if exists pin_insert on public.pinned_messages;
create policy pin_insert on public.pinned_messages
  for insert to authenticated
  with check (
    is_conv_member(conversation_id)
    and pinned_by = (select auth.uid())
    and exists (
      select 1 from public.messages m
      where m.id = pinned_messages.message_id
        and m.conversation_id = pinned_messages.conversation_id));

drop policy if exists krr_select on public.key_reset_requests;
create policy krr_select on public.key_reset_requests
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from family_members fm1
      join family_members fm2 on fm2.family_id = fm1.family_id
      where fm1.user_id = (select auth.uid())
        and fm1.role in ('dad', 'mom')
        and fm2.user_id = key_reset_requests.user_id
    )
  );

drop policy if exists ub_select on public.user_blocks;
create policy ub_select on public.user_blocks
  for select to authenticated
  using (blocker_id = (select auth.uid())
         or is_parent_of((select auth.uid()), blocker_id));

drop policy if exists ub_insert on public.user_blocks;
create policy ub_insert on public.user_blocks
  for insert to authenticated
  with check (
    blocker_id = (select auth.uid())
    and not rls.is_parent_of(blocked_id, (select auth.uid()))
  );

drop policy if exists ub_delete on public.user_blocks;
create policy ub_delete on public.user_blocks
  for delete to authenticated
  using (blocker_id = (select auth.uid()));

drop policy if exists cud_select on public.child_usage_daily;
create policy cud_select on public.child_usage_daily
  for select to authenticated
  using (child_id = (select auth.uid())
         or is_parent_of((select auth.uid()), child_id));

drop policy if exists cud_insert on public.child_usage_daily;
create policy cud_insert on public.child_usage_daily
  for insert to authenticated
  with check (child_id = (select auth.uid()));

drop policy if exists cud_update on public.child_usage_daily;
create policy cud_update on public.child_usage_daily
  for update to authenticated
  using (child_id = (select auth.uid()))
  with check (child_id = (select auth.uid()));

drop policy if exists gsc_select on public.game_scores;
create policy gsc_select on public.game_scores
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or is_game_lobby_peer(user_id)
    or is_parent_of((select auth.uid()), user_id)
  );

drop policy if exists gsc_insert on public.game_scores;
create policy gsc_insert on public.game_scores
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and not is_quiet_blocked((select auth.uid()))
    and games_allowed((select auth.uid()))
    and (
      select count(*) from public.game_scores gs2
      where gs2.user_id = (select auth.uid())
        and gs2.created_at > now() - interval '24 hours'
    ) < 200
  );

drop policy if exists ur_select on public.user_reports;
create policy ur_select on public.user_reports
  for select to authenticated
  using (reporter_id = (select auth.uid())
         or is_parent_of((select auth.uid()), reporter_id));

drop policy if exists ur_insert on public.user_reports;
create policy ur_insert on public.user_reports
  for insert to authenticated
  with check (reporter_id = (select auth.uid()));

drop policy if exists fi_select on public.family_invites;
create policy fi_select on public.family_invites
  for select to authenticated
  using (inviter_id = (select auth.uid()) or invitee_id = (select auth.uid()));

-- ============ 4. Games: giu lobby/private semantics ============================

drop policy if exists gs_select on public.game_sessions;
create policy gs_select on public.game_sessions
  for select to authenticated
  using (
    is_conv_member(conversation_id)
    or is_parent_of_member(conversation_id)
    or (visibility = 'public' and (
         is_game_lobby_peer(created_by)
         or (select auth.uid()) in (p1_id, p2_id)
         or is_parent_of((select auth.uid()), p1_id)
         or is_parent_of((select auth.uid()), p2_id)))
  );

drop policy if exists gs_insert on public.game_sessions;
create policy gs_insert on public.game_sessions
  for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and p1_id = (select auth.uid())
    and not is_quiet_blocked((select auth.uid()))
    and games_allowed((select auth.uid()))
    and (
      (visibility = 'private'
        and conversation_id is not null
        and is_conv_member(conversation_id)
        and not is_conv_approval_pending(conversation_id))
      or (visibility = 'public' and conversation_id is null)
    ));

drop policy if exists gs_update on public.game_sessions;
create policy gs_update on public.game_sessions
  for update to authenticated
  using (
    (select auth.uid()) in (p1_id, p2_id)
    or (status = 'pending' and (
         is_conv_member(conversation_id)
         or (visibility = 'public' and is_game_lobby_peer(created_by))))
  )
  with check (
    (select auth.uid()) in (p1_id, p2_id)
    or (status = 'cancelled' and (
         is_conv_member(conversation_id)
         or (visibility = 'public' and is_game_lobby_peer(created_by))))
    or (visibility = 'public' and status = 'pending' and p2_id is null
        and is_game_lobby_peer(created_by))
  );

drop policy if exists gm_insert on public.game_moves;
create policy gm_insert on public.game_moves
  for insert to authenticated
  with check (
    player_id = (select auth.uid())
    and (conversation_id is null or is_conv_member(conversation_id))
    and not is_quiet_blocked((select auth.uid()))
    and games_allowed((select auth.uid()))
    and exists (select 1 from public.game_sessions s
                where s.id = session_id
                  and s.status = 'active'
                  and (select auth.uid()) in (s.p1_id, s.p2_id)));

-- ============ 5. Storage + restrictive deletion guards ========================

drop policy if exists att_delete on storage.objects;
create policy att_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'attachments'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (
      exists (select 1 from public.messages m
              where m.id = split_part(name, '/', 2)::uuid
                and m.conversation_id = split_part(name, '/', 1)::uuid
                and m.sender_id = (select auth.uid()))
      or (not exists (select 1 from public.messages m
                      where m.id = split_part(name, '/', 2)::uuid)
          and is_conv_member(split_part(name, '/', 1)::uuid))));

drop policy if exists avatar_insert on storage.objects;
create policy avatar_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and split_part(name, '/', 1) = 'avatars'
    and split_part(name, '/', 2) = (select auth.uid())::text
  );

drop policy if exists avatar_delete on storage.objects;
create policy avatar_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'attachments'
    and split_part(name, '/', 1) = 'avatars'
    and split_part(name, '/', 2) = (select auth.uid())::text
  );

drop policy if exists msg_insert_no_account_deletion on public.messages;
create policy msg_insert_no_account_deletion on public.messages
  as restrictive for insert to authenticated
  with check (not public.pc_account_deletion_active((select auth.uid())));

drop policy if exists storage_insert_no_account_deletion on storage.objects;
create policy storage_insert_no_account_deletion on storage.objects
  as restrictive for insert to authenticated
  with check (not public.pc_account_deletion_active((select auth.uid())));

drop policy if exists storage_update_no_account_deletion on storage.objects;
create policy storage_update_no_account_deletion on storage.objects
  as restrictive for update to authenticated
  using (not public.pc_account_deletion_active((select auth.uid())))
  with check (not public.pc_account_deletion_active((select auth.uid())));

-- ============ 6. Realtime policies ===========================================

drop policy if exists realtime_user_select on realtime.messages;
create policy realtime_user_select on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) like 'user:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part((select realtime.topic()), ':', 2)::uuid = (select auth.uid()));

drop policy if exists realtime_req_pgc_select on realtime.messages;
create policy realtime_req_pgc_select on realtime.messages
  for select to authenticated
  using (
    extension = 'postgres_changes'
    and (select realtime.topic()) like 'req:%'
    and (
      (
        (select realtime.topic()) like 'req:me:%'
        and split_part((select realtime.topic()), ':', 3)
            ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and split_part((select realtime.topic()), ':', 3)::uuid = (select auth.uid())
      )
      or (
        (select realtime.topic()) like 'req:fam:%'
        and split_part((select realtime.topic()), ':', 3)
            ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and is_family_member(
              split_part((select realtime.topic()), ':', 3)::uuid)
      )
    ));

drop policy if exists realtime_req_select on realtime.messages;
create policy realtime_req_select on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) like 'req:%'
    and (
      (
        (select realtime.topic()) like 'req:me:%'
        and split_part((select realtime.topic()), ':', 3)
            ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and split_part((select realtime.topic()), ':', 3)::uuid = (select auth.uid())
      )
      or (
        (select realtime.topic()) like 'req:fam:%'
        and split_part((select realtime.topic()), ':', 3)
            ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and is_family_member(
              split_part((select realtime.topic()), ':', 3)::uuid)
      )
    ));

drop policy if exists realtime_presence_dm_select on realtime.messages;
create policy realtime_presence_dm_select on realtime.messages
  for select to authenticated
  using (
    extension = 'presence'
    and (select realtime.topic()) like 'presence:dm:%'
    and split_part((select realtime.topic()), ':', 3)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part((select realtime.topic()), ':', 4)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (select auth.uid()) in (
      split_part((select realtime.topic()), ':', 3)::uuid,
      split_part((select realtime.topic()), ':', 4)::uuid));

drop policy if exists realtime_presence_dm_insert on realtime.messages;
create policy realtime_presence_dm_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'presence'
    and (select realtime.topic()) like 'presence:dm:%'
    and split_part((select realtime.topic()), ':', 3)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part((select realtime.topic()), ':', 4)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (select auth.uid()) in (
      split_part((select realtime.topic()), ':', 3)::uuid,
      split_part((select realtime.topic()), ':', 4)::uuid));

drop policy if exists realtime_callsig_select on realtime.messages;
create policy realtime_callsig_select on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) like 'callsig:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and calls_allowed((select auth.uid()))
    and exists (
      select 1 from public.call_logs cl
      where cl.id = split_part((select realtime.topic()), ':', 2)::uuid
        and (select auth.uid()) in (cl.caller_id, cl.callee_id)
        and not is_conv_approval_pending(cl.conversation_id)
    )
  );

drop policy if exists realtime_callsig_insert on realtime.messages;
create policy realtime_callsig_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'broadcast'
    and (select realtime.topic()) like 'callsig:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and calls_allowed((select auth.uid()))
    and exists (
      select 1 from public.call_logs cl
      where cl.id = split_part((select realtime.topic()), ':', 2)::uuid
        and (select auth.uid()) in (cl.caller_id, cl.callee_id)
        and not is_conv_approval_pending(cl.conversation_id)
    )
  );
