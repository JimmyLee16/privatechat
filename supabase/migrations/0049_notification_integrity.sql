-- 0049_notification_integrity.sql — W1-D
-- Durable notification idempotency + shared rate-limit buckets + subscription cap.
-- Coordinator apply tuần tự; lane KHÔNG execute migration này trên remote.

-- ============ Durable event dedupe (service-role only) ============
create table if not exists public.notification_dedupe (
  event_id    text primary key
              check (char_length(event_id) between 8 and 128),
  event_kind  text not null check (char_length(event_kind) between 1 and 32),
  actor_id    uuid not null,
  resource_id text not null check (char_length(resource_id) between 1 and 128),
  created_at  timestamptz not null default now()
);

create index if not exists notification_dedupe_created_idx
  on public.notification_dedupe (created_at);

alter table public.notification_dedupe enable row level security;
revoke all on public.notification_dedupe from anon, authenticated;
grant select, insert, delete on public.notification_dedupe to service_role;

-- Insert-or-ignore là atomic dưới concurrent webhook/notify. Cùng event_id
-- nhưng đổi kind/actor/resource vẫn trả false (không cho pre-claim/rebind).
create or replace function public.claim_notification_event(
  p_event_id text,
  p_kind text,
  p_actor_id uuid,
  p_resource_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claimed boolean;
begin
  if p_event_id is null
     or p_event_id !~ '^[A-Za-z0-9._:-]{8,128}$'
     or p_kind is null or char_length(p_kind) not between 1 and 32
     or p_actor_id is null
     or p_resource_id is null or char_length(p_resource_id) not between 1 and 128 then
    raise exception 'invalid_notification_event';
  end if;

  insert into public.notification_dedupe(event_id, event_kind, actor_id, resource_id)
  values (p_event_id, p_kind, p_actor_id, p_resource_id)
  on conflict (event_id) do nothing
  returning true into v_claimed;

  return coalesce(v_claimed, false);
end;
$$;

revoke all on function public.claim_notification_event(text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.claim_notification_event(text, text, uuid, text)
  to service_role;

-- ============ Atomic fixed-window rate limit (service-role only) ============
create table if not exists public.rate_limit_buckets (
  key                text primary key check (char_length(key) between 1 and 512),
  window_started_at  timestamptz not null,
  count              integer not null check (count >= 0),
  expires_at         timestamptz not null
);

create index if not exists rate_limit_buckets_expires_idx
  on public.rate_limit_buckets (expires_at);

alter table public.rate_limit_buckets enable row level security;
revoke all on public.rate_limit_buckets from anon, authenticated;
grant select, insert, update, delete on public.rate_limit_buckets to service_role;

-- Một INSERT ... ON CONFLICT DO UPDATE duy nhất giữ lock row tới khi hàm kết
-- thúc. Request bị chặn không tăng count; bucket hết hạn reset trong cùng lệnh.
create or replace function public.consume_rate_limit(
  p_key text,
  p_limit integer,
  p_window_ms integer
)
returns table(allowed boolean, retry_after_sec integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window interval;
  v_bucket public.rate_limit_buckets%rowtype;
  v_retry integer;
begin
  if p_key is null or char_length(p_key) not between 1 and 512
     or p_limit is null or p_limit not between 1 and 10000
     or p_window_ms is null or p_window_ms not between 1000 and 86400000 then
    raise exception 'invalid_rate_limit_options';
  end if;
  v_window := make_interval(secs => p_window_ms / 1000.0);

  insert into public.rate_limit_buckets(key, window_started_at, count, expires_at)
  values (p_key, v_now, 1, v_now + v_window)
  on conflict (key) do update set
    window_started_at = case
      when public.rate_limit_buckets.expires_at <= v_now then v_now
      else public.rate_limit_buckets.window_started_at
    end,
    count = case
      when public.rate_limit_buckets.expires_at <= v_now then 1
      else public.rate_limit_buckets.count + 1
    end,
    expires_at = case
      when public.rate_limit_buckets.expires_at <= v_now then v_now + v_window
      else public.rate_limit_buckets.expires_at
    end
  where public.rate_limit_buckets.expires_at <= v_now
     or public.rate_limit_buckets.count < p_limit
  returning * into v_bucket;

  if found then
    return query select true, 0;
    return;
  end if;

  select greatest(1, ceil(extract(epoch from (b.expires_at - v_now)))::integer)
    into v_retry
    from public.rate_limit_buckets b
    where b.key = p_key;
  return query select false, coalesce(v_retry, 1);
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer)
  to service_role;

-- ============ Push subscription cap (race-safe, 10/user) ============
-- Route cũng pre-check để trả lỗi rõ; trigger này là boundary cuối cho mọi
-- insert, kể cả concurrent subscribe/upsert. Re-subscribe cùng endpoint được
-- phép khi user đã đạt cap vì nó không tạo thêm thiết bị.
create or replace function public.enforce_push_subscription_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  -- Update trên cùng account không làm tăng số devices (đổi endpoint/metadata);
  -- chỉ INSERT hoặc takeover sang user khác mới cần cap.
  if tg_op = 'UPDATE' and old.user_id = new.user_id then
    return new;
  end if;

  -- Serialize phần check-count + insert của cùng user trong toàn transaction.
  perform pg_advisory_xact_lock(hashtext(new.user_id::text));
  if exists (
    select 1 from public.push_subscriptions s
    where s.endpoint = new.endpoint and s.user_id = new.user_id
  ) then
    return new;
  end if;

  select count(*) into v_count
    from public.push_subscriptions s
    where s.user_id = new.user_id;
  if v_count >= 10 then
    raise exception 'subscription_cap_exceeded';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_push_subscription_cap()
  from public, anon, authenticated;

drop trigger if exists trg_push_subscription_cap on public.push_subscriptions;
create trigger trg_push_subscription_cap
  before insert or update of user_id, endpoint on public.push_subscriptions
  for each row execute function public.enforce_push_subscription_cap();
