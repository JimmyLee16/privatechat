-- 0050_account_deletion_lifecycle.sql — W1-F / SEC-07
-- Durable, idempotent account deletion + Storage cleanup queue + server message expiry.
-- KHÔNG apply trực tiếp lên remote từ lane. Storage objects chỉ bị xoá bởi worker qua
-- Storage API; SQL dưới đây KHÔNG DELETE/UPDATE storage.objects.

-- ============ 1. Durable queues (service-role only) ============
create table if not exists public.account_deletion_jobs (
  id                   uuid primary key default gen_random_uuid(),
  uid                  uuid not null, -- giữ audit sau khi auth.users đã mất; cố ý không FK
  status               text not null default 'pending'
                       check (status in ('pending','deleting','failed','done')),
  step                 text not null default 'revoke_sessions'
                       check (step in ('revoke_sessions','storage','database',
                                       'storage_verify','delete_user','done')),
  error                text,
  resume_token_hash    text not null,
  attempts             integer not null default 0 check (attempts >= 0),
  storage_plan_cursor  uuid,
  storage_plan_done    boolean not null default false,
  lease_owner          text,
  lease_expires_at     timestamptz,
  next_retry_at        timestamptz not null default now(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create unique index if not exists account_deletion_one_active
  on public.account_deletion_jobs (uid) where status <> 'done';
create index if not exists account_deletion_due_idx
  on public.account_deletion_jobs (next_retry_at, created_at)
  where status <> 'done';

create table if not exists public.storage_cleanup_jobs (
  id                uuid primary key default gen_random_uuid(),
  account_job_id    uuid references public.account_deletion_jobs(id) on delete set null,
  conv_id           uuid, -- cố ý không FK: message/conv có thể đã bị hard-delete
  message_id        uuid,
  bucket_id         text not null default 'attachments',
  prefix            text not null check (prefix <> '' and left(prefix, 1) <> '/'
                                         and position('..' in prefix) = 0),
  status            text not null default 'pending'
                    check (status in ('pending','running','failed','done')),
  attempts          integer not null default 0 check (attempts >= 0),
  error             text,
  lease_owner       text,
  lease_expires_at  timestamptz,
  next_retry_at     timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (bucket_id, prefix)
);

create index if not exists storage_cleanup_due_idx
  on public.storage_cleanup_jobs (next_retry_at, created_at) where status <> 'done';
create index if not exists storage_cleanup_account_idx
  on public.storage_cleanup_jobs (account_job_id, status);

alter table public.account_deletion_jobs enable row level security;
alter table public.account_deletion_jobs force row level security;
alter table public.storage_cleanup_jobs enable row level security;
alter table public.storage_cleanup_jobs force row level security;
revoke all on public.account_deletion_jobs from public, anon, authenticated;
revoke all on public.storage_cleanup_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.account_deletion_jobs to service_role;
grant select, insert, update, delete on public.storage_cleanup_jobs to service_role;

create or replace function public.pc_deletion_touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.pc_deletion_touch_updated_at() from public, anon, authenticated;
grant execute on function public.pc_deletion_touch_updated_at() to service_role;

drop trigger if exists trg_account_deletion_touch on public.account_deletion_jobs;
create trigger trg_account_deletion_touch before update on public.account_deletion_jobs
  for each row execute function public.pc_deletion_touch_updated_at();
drop trigger if exists trg_storage_cleanup_touch on public.storage_cleanup_jobs;
create trigger trg_storage_cleanup_touch before update on public.storage_cleanup_jobs
  for each row execute function public.pc_deletion_touch_updated_at();

-- Chặn writes mới ngay khi deletion được yêu cầu. Global signOut thu hồi refresh
-- token nhưng access JWT có thể sống tới expiry; restrictive policies đóng khe hở đó.
create or replace function public.pc_account_deletion_active(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  -- Authenticated chỉ được probe chính mình; service_role (auth.uid null) được
  -- dùng cho worker. Tránh biến hàm thành deletion-state oracle cho UUID khác.
  select (auth.uid() is null or auth.uid() = p_uid) and exists(
    select 1 from public.account_deletion_jobs
     where uid = p_uid and status <> 'done')
$$;
revoke all on function public.pc_account_deletion_active(uuid) from public, anon;
grant execute on function public.pc_account_deletion_active(uuid)
  to authenticated, service_role;

drop policy if exists msg_insert_no_account_deletion on public.messages;
create policy msg_insert_no_account_deletion on public.messages
  as restrictive for insert to authenticated
  with check (not public.pc_account_deletion_active(auth.uid()));
drop policy if exists storage_insert_no_account_deletion on storage.objects;
create policy storage_insert_no_account_deletion on storage.objects
  as restrictive for insert to authenticated
  with check (not public.pc_account_deletion_active(auth.uid()));
drop policy if exists storage_update_no_account_deletion on storage.objects;
create policy storage_update_no_account_deletion on storage.objects
  as restrictive for update to authenticated
  using (not public.pc_account_deletion_active(auth.uid()))
  with check (not public.pc_account_deletion_active(auth.uid()));

-- ============ 2. Server-authoritative INSERT timestamps ============
-- Offline outbox được giữ created_at gốc trong cửa sổ 7 ngày (clock skew tương lai
-- tối đa 5 phút). expires_at LUÔN do server tính lại từ timer hiện tại của conv;
-- client-supplied expires_at không còn là cách kéo dài/xoá nhẩm tin.
create or replace function public.set_message_expiry()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_after interval;
begin
  if new.created_at is null then new.created_at := now(); end if;
  if new.created_at < now() - interval '7 days'
     or new.created_at > now() + interval '5 minutes' then
    raise exception 'created_at_out_of_bounds';
  end if;
  select disappearing_after into v_after
    from public.conversations where id = new.conversation_id;
  new.expires_at := case when v_after is null then null else now() + v_after end;
  return new;
end $$;
revoke all on function public.set_message_expiry() from public, anon, authenticated;
grant execute on function public.set_message_expiry() to service_role;

-- Mọi hard-delete message (cron 0034/0043, account RPC, delete tay) phải để lại
-- durable Storage job. GUC transaction-local liên kết cascade deletes về account job.
create or replace function public.pc_enqueue_deleted_message_storage()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_account uuid := nullif(current_setting('app.account_deletion_job', true), '')::uuid;
begin
  insert into public.storage_cleanup_jobs
    (account_job_id, conv_id, message_id, prefix)
  values (v_account, old.conversation_id, old.id,
          old.conversation_id::text || '/' || old.id::text || '/')
  on conflict (bucket_id, prefix) do update
    set account_job_id = coalesce(excluded.account_job_id,
                                  public.storage_cleanup_jobs.account_job_id),
        -- Delete mới trên prefix đã done phải mở lại job; nếu không,
        -- storage_verify chỉ đếm non-done sẽ bỏ sót object (review MEDIUM).
        status = 'pending', lease_owner = null, lease_expires_at = null,
        next_retry_at = now(), error = null;
  return old;
end $$;
revoke all on function public.pc_enqueue_deleted_message_storage()
  from public, anon, authenticated;
grant execute on function public.pc_enqueue_deleted_message_storage() to service_role;

drop trigger if exists trg_message_storage_cleanup on public.messages;
create trigger trg_message_storage_cleanup after delete on public.messages
  for each row execute function public.pc_enqueue_deleted_message_storage();

-- ============ 3. Shared lease guards ============
create or replace function public.pc_account_job_for_worker(
  p_job uuid, p_worker text, p_step text
) returns public.account_deletion_jobs
language plpgsql security definer set search_path = public as $$
declare v_job public.account_deletion_jobs%rowtype;
begin
  select * into v_job from public.account_deletion_jobs where id = p_job for update;
  if not found then raise exception 'job_not_found'; end if;
  if v_job.lease_owner is distinct from p_worker
     or v_job.lease_expires_at is null or v_job.lease_expires_at <= now()
     or v_job.status <> 'deleting' or v_job.step <> p_step then
    raise exception 'job_lease_lost';
  end if;
  return v_job;
end $$;
revoke all on function public.pc_account_job_for_worker(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.pc_account_job_for_worker(uuid, text, text)
  to service_role;

-- ============ 4. Create / claim / resume / fail ============
create or replace function public.pc_request_account_deletion(
  p_uid uuid, p_resume_token_hash text
) returns public.account_deletion_jobs
language plpgsql security definer set search_path = public as $$
declare v_job public.account_deletion_jobs%rowtype;
begin
  if p_uid is null or p_resume_token_hash is null
     or char_length(p_resume_token_hash) <> 64 then
    raise exception 'invalid_deletion_request';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_uid::text));
  select * into v_job from public.account_deletion_jobs
   where uid = p_uid and status <> 'done' for update;
  if found then
    update public.account_deletion_jobs set resume_token_hash = p_resume_token_hash
     where id = v_job.id returning * into v_job;
  else
    insert into public.account_deletion_jobs (uid, resume_token_hash)
    values (p_uid, p_resume_token_hash) returning * into v_job;
  end if;
  -- Avatar là prefix của chính user; attachments của messages được plan theo batch.
  insert into public.storage_cleanup_jobs (account_job_id, prefix)
  values (v_job.id, 'avatars/' || p_uid::text || '/')
  on conflict (bucket_id, prefix) do update
    set account_job_id = excluded.account_job_id;
  return v_job;
end $$;
revoke all on function public.pc_request_account_deletion(uuid, text)
  from public, anon, authenticated;
grant execute on function public.pc_request_account_deletion(uuid, text) to service_role;

create or replace function public.pc_claim_account_deletion(
  p_job uuid, p_resume_token_hash text, p_worker text
) returns public.account_deletion_jobs
language plpgsql security definer set search_path = public as $$
declare v_job public.account_deletion_jobs%rowtype;
begin
  select * into v_job from public.account_deletion_jobs where id = p_job for update;
  if not found or v_job.resume_token_hash <> p_resume_token_hash then
    raise exception 'invalid_resume_token';
  end if;
  if v_job.status = 'done' then return v_job; end if;
  if v_job.status = 'deleting' and v_job.lease_expires_at > now() then
    raise exception 'job_locked';
  end if;
  if v_job.status in ('pending','failed') and v_job.next_retry_at > now() then
    raise exception 'retry_not_due';
  end if;
  update public.account_deletion_jobs set
    status = 'deleting', lease_owner = p_worker,
    lease_expires_at = now() + interval '60 seconds',
    attempts = attempts + 1, error = null
   where id = p_job returning * into v_job;
  return v_job;
end $$;
revoke all on function public.pc_claim_account_deletion(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.pc_claim_account_deletion(uuid, text, text)
  to service_role;

-- Coordinator/worker không có resume token và không thể thu hồi JWT ban đầu.
-- Vì vậy scheduler chỉ claim các job ĐÃ qua revoke_sessions.
create or replace function public.pc_claim_next_account_deletion(p_worker text)
returns public.account_deletion_jobs
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_job public.account_deletion_jobs%rowtype;
begin
  select id into v_id from public.account_deletion_jobs
   where status <> 'done' and step <> 'revoke_sessions'
     and ((status = 'deleting' and lease_expires_at <= now())
       or (status in ('pending','failed') and next_retry_at <= now()))
   order by created_at limit 1 for update skip locked;
  if not found then return null; end if;
  update public.account_deletion_jobs set
    status = 'deleting', lease_owner = p_worker,
    lease_expires_at = now() + interval '60 seconds', attempts = attempts + 1,
    error = null
   where id = v_id returning * into v_job;
  return v_job;
end $$;
revoke all on function public.pc_claim_next_account_deletion(text)
  from public, anon, authenticated;
grant execute on function public.pc_claim_next_account_deletion(text) to service_role;

create or replace function public.pc_advance_account_deletion(
  p_job uuid, p_worker text, p_expected text
) returns public.account_deletion_jobs
language plpgsql security definer set search_path = public as $$
declare
  v_job public.account_deletion_jobs%rowtype;
  v_next text;
begin
  v_job := public.pc_account_job_for_worker(p_job, p_worker, p_expected);
  v_next := case p_expected
    when 'revoke_sessions' then 'storage'
    when 'storage' then 'database'
    when 'storage_verify' then 'delete_user'
    when 'delete_user' then 'done'
    else null end;
  if v_next is null then raise exception 'invalid_deletion_step'; end if;
  update public.account_deletion_jobs set
    step = v_next, status = case when v_next = 'done' then 'done' else 'pending' end,
    lease_owner = null, lease_expires_at = null, next_retry_at = now(), error = null
   where id = p_job returning * into v_job;
  return v_job;
end $$;
revoke all on function public.pc_advance_account_deletion(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.pc_advance_account_deletion(uuid, text, text)
  to service_role;

create or replace function public.pc_defer_account_deletion(
  p_job uuid, p_worker text, p_delay_seconds integer default 0
) returns public.account_deletion_jobs
language plpgsql security definer set search_path = public as $$
declare
  v_job public.account_deletion_jobs%rowtype;
  v_step text;
begin
  select step into v_step from public.account_deletion_jobs where id = p_job;
  v_job := public.pc_account_job_for_worker(p_job, p_worker, v_step);
  if v_job.step not in ('storage','storage_verify') then
    raise exception 'invalid_deletion_step';
  end if;
  update public.account_deletion_jobs set status = 'pending', lease_owner = null,
    lease_expires_at = null,
    next_retry_at = now() + make_interval(secs => least(300, greatest(0, p_delay_seconds)))
   where id = p_job returning * into v_job;
  return v_job;
end $$;
revoke all on function public.pc_defer_account_deletion(uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.pc_defer_account_deletion(uuid, text, integer)
  to service_role;

drop function if exists public.pc_fail_account_deletion(uuid, text, text);
create or replace function public.pc_fail_account_deletion(
  p_job uuid, p_worker text, p_error text, p_failed_step text default null
) returns public.account_deletion_jobs
language plpgsql security definer set search_path = public as $$
declare v_job public.account_deletion_jobs%rowtype;
begin
  select * into v_job from public.account_deletion_jobs where id = p_job for update;
  if not found or v_job.lease_owner is distinct from p_worker then
    raise exception 'job_lease_lost';
  end if;
  update public.account_deletion_jobs set status = 'failed',
    step = coalesce(p_failed_step, step),
    error = left(coalesce(nullif(p_error, ''), 'unknown_step_error'), 1000),
    lease_owner = null, lease_expires_at = null,
    next_retry_at = now() + make_interval(secs => least(300, 2 * greatest(1, attempts)))
   where id = p_job returning * into v_job;
  return v_job;
end $$;
revoke all on function public.pc_fail_account_deletion(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.pc_fail_account_deletion(uuid, text, text, text)
  to service_role;

-- ============ 5. Storage planning + bounded Storage jobs ============
create or replace function public.pc_plan_account_storage(
  p_job uuid, p_worker text, p_limit integer default 100
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_job public.account_deletion_jobs%rowtype;
  r record;
  v_count integer := 0;
  v_limit integer := least(250, greatest(1, coalesce(p_limit, 100)));
begin
  v_job := public.pc_account_job_for_worker(p_job, p_worker, 'storage');
  if v_job.storage_plan_done then return 0; end if;
  for r in
    select m.id, m.conversation_id from public.messages m
     where m.sender_id = v_job.uid
       and (v_job.storage_plan_cursor is null or m.id > v_job.storage_plan_cursor)
     order by m.id limit v_limit
  loop
    insert into public.storage_cleanup_jobs
      (account_job_id, conv_id, message_id, prefix)
    values (p_job, r.conversation_id, r.id,
            r.conversation_id::text || '/' || r.id::text || '/')
    on conflict (bucket_id, prefix) do update
      set account_job_id = excluded.account_job_id;
    v_count := v_count + 1;
    v_job.storage_plan_cursor := r.id;
  end loop;
  update public.account_deletion_jobs set
    storage_plan_cursor = v_job.storage_plan_cursor,
    storage_plan_done = v_count < v_limit
   where id = p_job;
  return v_count;
end $$;
revoke all on function public.pc_plan_account_storage(uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.pc_plan_account_storage(uuid, text, integer)
  to service_role;

-- p_account NULL = chỉ expired/orphan jobs; account jobs chỉ chạy trong account
-- state machine để không bị worker thường đánh dấu xong trước deleteUser.
create or replace function public.pc_claim_next_storage_cleanup(
  p_worker text, p_account uuid default null
) returns public.storage_cleanup_jobs
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_job public.storage_cleanup_jobs%rowtype;
begin
  select id into v_id from public.storage_cleanup_jobs
   where ((p_account is null and account_job_id is null)
       or (p_account is not null and account_job_id = p_account))
     and ((status = 'running' and lease_expires_at <= now())
       or (status in ('pending','failed') and next_retry_at <= now()))
   order by created_at limit 1 for update skip locked;
  if not found then return null; end if;
  update public.storage_cleanup_jobs set status = 'running', lease_owner = p_worker,
    lease_expires_at = now() + interval '60 seconds', attempts = attempts + 1,
    error = null
   where id = v_id returning * into v_job;
  return v_job;
end $$;
revoke all on function public.pc_claim_next_storage_cleanup(text, uuid)
  from public, anon, authenticated;
grant execute on function public.pc_claim_next_storage_cleanup(text, uuid)
  to service_role;

create or replace function public.pc_finish_storage_cleanup(
  p_job uuid, p_worker text, p_outcome text, p_error text default null
) returns public.storage_cleanup_jobs
language plpgsql security definer set search_path = public as $$
declare v_job public.storage_cleanup_jobs%rowtype;
begin
  select * into v_job from public.storage_cleanup_jobs where id = p_job for update;
  if not found or v_job.lease_owner is distinct from p_worker then
    raise exception 'storage_lease_lost';
  end if;
  if p_outcome not in ('done','retry','failed') then
    raise exception 'invalid_storage_outcome';
  end if;
  update public.storage_cleanup_jobs set
    status = case p_outcome when 'done' then 'done'
                            when 'retry' then 'pending' else 'failed' end,
    error = case when p_outcome = 'failed'
                 then left(coalesce(p_error, 'storage_cleanup_failed'), 1000) end,
    lease_owner = null, lease_expires_at = null,
    next_retry_at = case when p_outcome = 'done' then now()
      else now() + make_interval(secs => least(300, 2 * greatest(1, attempts))) end
   where id = p_job returning * into v_job;
  return v_job;
end $$;
revoke all on function public.pc_finish_storage_cleanup(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.pc_finish_storage_cleanup(uuid, text, text, text)
  to service_role;

create or replace function public.pc_account_storage_open_count(
  p_job uuid, p_worker text
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_job public.account_deletion_jobs%rowtype;
  v_step text;
  v_count integer;
begin
  select step into v_step from public.account_deletion_jobs where id = p_job;
  v_job := public.pc_account_job_for_worker(p_job, p_worker, v_step);
  if v_step not in ('storage','storage_verify') then
    raise exception 'invalid_deletion_step';
  end if;
  -- Pure count: KHÔNG requeue tại đây. Requeue nằm đúng một lần trong transition
  -- database→storage_verify; nếu đặt ở đây worker sẽ drain/requeue vô hạn.
  select count(*) into v_count from public.storage_cleanup_jobs
   where account_job_id = p_job and status <> 'done';
  return v_count;
end $$;
revoke all on function public.pc_account_storage_open_count(uuid, text)
  from public, anon, authenticated;
grant execute on function public.pc_account_storage_open_count(uuid, text)
  to service_role;

-- ============ 6. Atomic public DB cleanup ============
create or replace function public.pc_account_delete_public_data(
  p_job uuid, p_worker text
) returns public.account_deletion_jobs
language plpgsql security definer set search_path = public as $$
declare
  v_job public.account_deletion_jobs%rowtype;
  v_uid uuid;
begin
  v_job := public.pc_account_job_for_worker(p_job, p_worker, 'database');
  v_uid := v_job.uid;
  perform set_config('app.account_deletion_job', p_job::text, true);

  delete from public.message_reactions where user_id = v_uid;
  delete from public.game_moves where player_id = v_uid;
  delete from public.game_scores where user_id = v_uid;
  delete from public.game_sessions
   where created_by = v_uid or p1_id = v_uid or p2_id = v_uid or winner_id = v_uid;
  delete from public.call_logs where caller_id = v_uid or callee_id = v_uid;
  delete from public.pinned_messages where pinned_by = v_uid;
  delete from public.messages where sender_id = v_uid;

  -- Xoá conv mồ côi/1 người; shared conv được giữ cho members còn lại.
  delete from public.conversations c
   where (c.created_by = v_uid or exists (
            select 1 from public.conversation_members mine
             where mine.conversation_id = c.id and mine.user_id = v_uid))
     and not exists (select 1 from public.conversation_members other
                      where other.conversation_id = c.id and other.user_id <> v_uid);
  update public.conversations set created_by = null where created_by = v_uid;
  delete from public.conversation_members where user_id = v_uid;
  delete from public.conversation_member_keys where owner_id = v_uid or audience_id = v_uid;

  update public.contact_requests set decided_by = null where decided_by = v_uid;
  delete from public.contact_requests where child_id = v_uid or contact_id = v_uid;
  update public.approved_contacts set approved_by = null where approved_by = v_uid;
  delete from public.approved_contacts where child_id = v_uid or contact_id = v_uid;
  update public.child_controls set updated_by = null where updated_by = v_uid;
  delete from public.child_controls where child_id = v_uid;
  update public.key_reset_requests set approver_id = null where approver_id = v_uid;
  delete from public.key_reset_requests where user_id = v_uid;
  update public.families set created_by = null where created_by = v_uid;
  delete from public.family_invites where inviter_id = v_uid or invitee_id = v_uid;
  delete from public.notify_tokens where user_id = v_uid;
  delete from public.push_subscriptions where user_id = v_uid;
  delete from public.user_key_backups where user_id = v_uid;
  delete from public.webauthn_credentials where user_id = v_uid;
  delete from public.webauthn_challenges where user_id = v_uid;
  delete from public.user_blocks where blocker_id = v_uid or blocked_id = v_uid;
  delete from public.child_usage_daily where child_id = v_uid;
  delete from public.user_reports where reporter_id = v_uid or target_id = v_uid;
  delete from public.notification_dedupe where actor_id = v_uid;
  delete from public.family_members where user_id = v_uid;

  -- Requeue đúng một lần khi vào storage_verify: mọi prefix, kể cả avatar và
  -- prefix đã done, được list lại để bắt object commit muộn. open_count chỉ đếm.
  update public.storage_cleanup_jobs
     set status = 'pending', lease_owner = null, lease_expires_at = null,
         next_retry_at = now(), error = null
   where account_job_id = p_job and status = 'done';

  -- Transition nằm trong CÙNG transaction với cleanup. Nếu response bị mất, resume
  -- đọc đúng step storage_verify; nếu bất kỳ DELETE nào lỗi, toàn bộ rollback.
  update public.account_deletion_jobs set step = 'storage_verify', status = 'pending',
    lease_owner = null, lease_expires_at = null, next_retry_at = now(), error = null
   where id = p_job returning * into v_job;
  return v_job;
end $$;
revoke all on function public.pc_account_delete_public_data(uuid, text)
  from public, anon, authenticated;
grant execute on function public.pc_account_delete_public_data(uuid, text)
  to service_role;

-- Scheduler integration (coordinator): gọi POST /api/account/delete bằng worker secret
-- mỗi phút. Mỗi invocation chỉ claim/defer một số batch nhỏ và trả response; KHÔNG có
-- background promise sống sau response. Cron có thể là external cron, Vercel Cron,
-- hoặc pg_cron+pg_net tới deployed app. 0034/0043 tiếp tục hard-delete expired rows;
-- trigger ở trên tạo jobs, worker mới list+remove bằng Storage API.
