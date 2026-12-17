-- 0025_lobby_withdraw.sql — cho phép joiner rút ghế khỏi phòng confirm
--
-- gs_update (0024) WITH CHECK chỉ cho `uid in (p1,p2)` HOẶC cancelled. Joiner
-- rút (p2_id → null, status giữ pending) làm new row không còn uid → bị chặn.
-- Thêm nhánh: new row là phòng public pending ghế trống → lobby peer được
-- trả ghế về trống (room vẫn sống, mở lại cho người khác).

drop policy if exists gs_update on public.game_sessions;
create policy gs_update on public.game_sessions
  for update to authenticated
  using (
    auth.uid() in (p1_id, p2_id)
    or (status = 'pending' and (
         is_conv_member(conversation_id)
         or (visibility = 'public' and is_game_lobby_peer(created_by))))
  )
  with check (
    auth.uid() in (p1_id, p2_id)
    or (status = 'cancelled' and (
         is_conv_member(conversation_id)
         or (visibility = 'public' and is_game_lobby_peer(created_by))))
    or (visibility = 'public' and status = 'pending' and p2_id is null
        and is_game_lobby_peer(created_by))
  );
