-- 0055_notification_delivery_state.sql — W6: lease-based delivery state trên notification_dedupe
-- Coordinator apply tuần tự sau 0054; lane KHÔNG execute migration này trên remote.
-- claim_notification_event giữ nguyên event_id semantics (insert-or-ignore, không rebind
-- kind/actor/resource) nhưng đổi return type sang table → phải DROP bản 4-arg cũ trước.
-- Trạng thái pending/sent/failed/dead + lease (lease_owner/lease_expires_at) do worker
-- điều khiển qua next_due_notification_events / complete_notification_event.
-- Retention-safe: không thêm FK; xoá theo actor_id ở 0050 vẫn chạy; due index là partial
-- nên row terminal (sent/dead) không còn trong queue; retention purge row cũ an toàn vì
-- claim re-insert với default đầy đủ.

-- ============ 1. Columns (idempotent: nullable → backfill → NOT NULL + check) ============
alter table public.notification_dedupe add column if not exists status text;
-- Row tạo trước 0055 đã được claim (claim=true = đã phát) → đánh dấu sent để worker
-- không phát lại. Re-run an toàn vì status không còn null.
update public.notification_dedupe set status = 'sent' where status is null;
alter table public.notification_dedupe alter column status set default 'pending';
alter table public.notification_dedupe alter column status set not null;
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.notification_dedupe'::regclass
       and conname = 'notification_dedupe_status_check'
  ) then
    alter table public.notification_dedupe
      add constraint notification_dedupe_status_check
      check (status in ('pending','sent','failed','dead'));
  end if;
end $$;

alter table public.notification_dedupe add column if not exists channel text;
update public.notification_dedupe
   set channel = split_part(event_id, ':', 1)
 where channel is null;
alter table public.notification_dedupe alter column channel set default 'push';
alter table public.notification_dedupe alter column channel set not null;
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.notification_dedupe'::regclass
       and conname = 'notification_dedupe_channel_check'
  ) then
    alter table public.notification_dedupe
      add constraint notification_dedupe_channel_check
      check (channel ~ '^[A-Za-z0-9_-]{1,32}$');
  end if;
end $$;

alter table public.notification_dedupe
  add column if not exists attempts integer not null default 0
    check (attempts >= 0),
  add column if not exists lease_owner text
    check (lease_owner is null or char_length(lease_owner) between 1 and 64),
  add column if not exists lease_expires_at timestamptz,
  add column if not exists next_retry_at timestamptz not null default now(),
  add column if not exists last_error text
    check (last_error is null or char_length(last_error) <= 500),
  add column if not exists payload jsonb
    check (payload is null
           or (jsonb_typeof(payload) = 'object'
               and octet_length(payload::text) <= 8192)),
  add column if not exists updated_at timestamptz not null default now();

-- Partial due index: chỉ row còn trong queue; retention purge row terminal không đụng.
create index if not exists notification_dedupe_due_idx
  on public.notification_dedupe (next_retry_at, created_at)
  where status in ('pending','failed');
-- 0050 xoá theo actor_id khi account deletion → index riêng, không đụng created_at index.
create index if not exists notification_dedupe_actor_idx
  on public.notification_dedupe (actor_id);

alter table public.notification_dedupe enable row level security;
alter table public.notification_dedupe force row level security;
revoke all on public.notification_dedupe from public, anon, authenticated;
grant select, insert, update, delete on public.notification_dedupe to service_role;

-- updated_at tự động trên mọi UPDATE (claim/complete/lease đều đi qua đây).
create or replace function public.pc_notification_dedupe_touch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.pc_notification_dedupe_touch()
  from public, anon, authenticated;
grant execute on function public.pc_notification_dedupe_touch() to service_role;

drop trigger if exists trg_notification_dedupe_touch on public.notification_dedupe;
create trigger trg_notification_dedupe_touch
  before update on public.notification_dedupe
  for each row execute function public.pc_notification_dedupe_touch();

-- ============ 2. claim_notification_event — đổi return type, giữ event_id semantics ============
-- Return type đổi boolean → table nên phải DROP bản cũ trước (CREATE OR REPLACE không đổi
-- được return type). Thêm p_payload (default null) để worker đọc payload đã duyệt khi lease;
-- call cũ 4 arg vẫn chạy được qua default. Cùng event_id nhưng khác channel vẫn là row
-- riêng (event_id đã có prefix channel từ route) — replay cùng channel mới trả claimed=false.
drop function if exists public.claim_notification_event(text, text, uuid, text);
create function public.claim_notification_event(
  p_event_id text,
  p_kind text,
  p_actor_id uuid,
  p_resource_id text,
  p_payload jsonb default null
)
returns table(claimed boolean, status text, retry_after_sec integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claimed boolean;
  v_status  text;
  v_retry   integer;
  v_channel text;
begin
  if p_event_id is null
     or p_event_id !~ '^[A-Za-z0-9._:-]{8,128}$'
     or p_kind is null or char_length(p_kind) not between 1 and 32
     or p_actor_id is null
     or p_resource_id is null or char_length(p_resource_id) not between 1 and 128 then
    raise exception 'invalid_notification_event';
  end if;

  -- Channel khoá theo prefix của event_id (route gửi '<channel>:<eventId>').
  v_channel := split_part(p_event_id, ':', 1);
  if v_channel !~ '^[A-Za-z0-9_-]{1,32}$' then
    raise exception 'invalid_notification_event';
  end if;

  -- Payload là metadata thông báo (title/body preview), KHÔNG phải message plaintext.
  -- Bắt buộc object, giới hạn 8KB, chặn key nhạy cảm để không thành kênh rò secret.
  if p_payload is not null then
    if jsonb_typeof(p_payload) is distinct from 'object'
       or octet_length(p_payload::text) > 8192
       or p_payload ?| array['private_key','secret','password','token',
                              'access_token','refresh_token','authorization'] then
      raise exception 'invalid_notification_payload';
    end if;
  end if;

  insert into public.notification_dedupe
    (event_id, event_kind, actor_id, resource_id, channel, payload)
  values (p_event_id, p_kind, p_actor_id, p_resource_id, v_channel, p_payload)
  on conflict (event_id) do nothing
  returning true, 'pending'::text, 0 into v_claimed, v_status, v_retry;

  if v_claimed is null then
    -- Event đã tồn tại: không rebind, trả trạng thái hiện tại + thời gian chờ retry.
    select false, d.status,
           case when d.status = 'failed' then
             greatest(0, ceil(extract(epoch from d.next_retry_at - clock_timestamp()))::integer)
           else 0 end
      into v_claimed, v_status, v_retry
      from public.notification_dedupe d
     where d.event_id = p_event_id;
  end if;

  return query select coalesce(v_claimed, false), v_status, coalesce(v_retry, 0);
end;
$$;

revoke all on function public.claim_notification_event(text, text, uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.claim_notification_event(text, text, uuid, text, jsonb)
  to service_role;

-- ============ 3. Worker claim theo lease: next_due_notification_events ============
-- Chọn row due (pending/failed, next_retry_at đã tới, lease hết hạn hoặc chưa có),
-- SKIP LOCKED để nhiều worker không đụng cùng row; lease 60s mặc định, attempts +1 mỗi
-- lần lease (attempt = số lần worker đã thử giao). Trả full row cho worker (service_role).
create function public.next_due_notification_events(
  p_worker text,
  p_limit integer default 20,
  p_lease_seconds integer default 60
)
returns setof public.notification_dedupe
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(200, greatest(1, coalesce(p_limit, 20)));
  v_lease integer := least(3600, greatest(10, coalesce(p_lease_seconds, 60)));
begin
  if p_worker is null or p_worker !~ '^[A-Za-z0-9._:-]{1,64}$' then
    raise exception 'invalid_notification_worker';
  end if;

  return query
  with due as (
    select event_id
      from public.notification_dedupe
     where status in ('pending','failed')
       and next_retry_at <= clock_timestamp()
       and (lease_expires_at is null or lease_expires_at <= clock_timestamp())
     order by next_retry_at, created_at
     limit v_limit
     for update skip locked
  )
  update public.notification_dedupe d
     set lease_owner = p_worker,
         lease_expires_at = clock_timestamp() + make_interval(secs => v_lease),
         attempts = d.attempts + 1,
         last_error = null
    from due
   where d.event_id = due.event_id
  returning d.*;
end;
$$;

revoke all on function public.next_due_notification_events(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.next_due_notification_events(text, integer, integer)
  to service_role;

-- ============ 4. complete_notification_event — sent / failed(+backoff, dead, alert) ============
-- Chỉ owner giữ lease còn hạn mới complete được. 'sent' là terminal; 'failed' tính
-- backoff min(300, 30*2^attempts) giây; attempts >= 6 → 'dead' + pg_notify alert; attempts >= 4
-- cũng alert (high attempts) để kịp can thiệp. last_error luôn redact + truncate 500 ký tự.
-- pg_notify payload chỉ chứa event_id/channel/attempts/status — không bao giờ gửi payload
-- thông báo hay last_error qua kênh alert.
create function public.complete_notification_event(
  p_event_id text,
  p_worker text,
  p_outcome text,
  p_error text default null
)
returns public.notification_dedupe
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.notification_dedupe%rowtype;
  v_err text;
begin
  if p_event_id is null or p_event_id !~ '^[A-Za-z0-9._:-]{8,128}$'
     or p_worker is null or p_worker !~ '^[A-Za-z0-9._:-]{1,64}$' then
    raise exception 'invalid_notification_event';
  end if;
  if p_outcome not in ('sent','failed') then
    raise exception 'invalid_notification_outcome';
  end if;

  select * into v_row
    from public.notification_dedupe
   where event_id = p_event_id
   for update;
  if not found then
    raise exception 'notification_event_not_found';
  end if;
  if v_row.lease_owner is distinct from p_worker
     or v_row.lease_expires_at is null
     or v_row.lease_expires_at <= clock_timestamp() then
    raise exception 'notification_lease_lost';
  end if;

  if p_outcome = 'sent' then
    update public.notification_dedupe
       set status = 'sent', lease_owner = null, lease_expires_at = null,
           last_error = null, next_retry_at = clock_timestamp()
     where event_id = p_event_id
    returning * into v_row;
    return v_row;
  end if;

  -- Redact chuỗi nhạy cảm trước khi lưu; truncate 500 ký tự (đúng với check của cột).
  v_err := left(coalesce(nullif(p_error, ''), 'unknown_error'), 500);
  v_err := regexp_replace(
    v_err,
    '(?i)(bearer|token|secret|password|api[_-]?key|authorization)[[:space:]]*[:=][[:space:]]*[^ ,;]+',
    '\1=<redacted>', 'g');

  if v_row.attempts >= 6 then
    update public.notification_dedupe
       set status = 'dead', lease_owner = null, lease_expires_at = null,
           last_error = v_err, next_retry_at = clock_timestamp()
     where event_id = p_event_id
    returning * into v_row;
    perform pg_notify('pc_notification_alert',
      jsonb_build_object('event_id', p_event_id, 'channel', v_row.channel,
                         'attempts', v_row.attempts, 'status', 'dead')::text);
    return v_row;
  end if;

  update public.notification_dedupe
     set status = 'failed', lease_owner = null, lease_expires_at = null,
         last_error = v_err,
         next_retry_at = clock_timestamp()
           + make_interval(secs => least(300, 30 * (2 ^ least(v_row.attempts, 9))))
   where event_id = p_event_id
  returning * into v_row;

  if v_row.attempts >= 4 then
    perform pg_notify('pc_notification_alert',
      jsonb_build_object('event_id', p_event_id, 'channel', v_row.channel,
                         'attempts', v_row.attempts,
                         'status', 'failed_high_attempts')::text);
  end if;
  return v_row;
end;
$$;

revoke all on function public.complete_notification_event(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.complete_notification_event(text, text, text, text)
  to service_role;
