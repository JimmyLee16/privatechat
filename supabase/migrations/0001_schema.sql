-- 0001_schema.sql — core chat schema (docs/db-schema.md §0001)
-- Server chỉ lưu ciphertext: message body / wrapped keys là bytea opaque;
-- metadata (ai chat ai, lúc nào) plaintext.

create extension if not exists citext;

-- ============ profiles — extends auth.users ============
create table if not exists profiles (
  id                  uuid primary key references auth.users(id) on delete cascade,
  username            citext unique not null,
  display_name        text,
  avatar_url          text,
  avatar_emoji        text,                        -- default avatar = emoji (kids-friendly)
  avatar_bg           text,                        -- pastel gradient key, vd 'peach'
  identity_public_key jsonb,                       -- ECDH P-256 JWK — public, wrap sender key
  created_at          timestamptz not null default now()
);

-- ============ conversations ============
create table if not exists conversations (
  id              uuid primary key default gen_random_uuid(),
  type            text not null check (type in ('dm', 'group')),
  name            text,                            -- group only
  avatar_url      text,
  avatar_emoji    text,
  theme_color     text not null default 'sky',     -- 1 trong 10 preset pastel
  dm_key          text unique,                     -- sort(uidA,uidB).join(':') — dedup DM
  created_by      uuid references profiles(id),
  last_message_at timestamptz,                     -- trigger update từ messages insert
  created_at      timestamptz not null default now()
);

-- ============ conversation_members ============
create table if not exists conversation_members (
  conversation_id uuid not null references conversations(id) on delete cascade,
  user_id         uuid not null references profiles(id) on delete cascade,
  role            text not null default 'member' check (role in ('admin', 'member')),
  last_read_at    timestamptz,                     -- unread badge fallback
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

-- ============ conversation_member_keys — sender keys wrapped per audience ============
-- Mỗi member có 1 sender key AES-256/conv; wrap cho audience = members khác + parents
-- (nếu owner là child). Rotate khi kick member → key_version+1 (row mới).
create table if not exists conversation_member_keys (
  conversation_id uuid not null references conversations(id) on delete cascade,
  owner_id        uuid not null references profiles(id) on delete cascade,
  audience_id     uuid not null references profiles(id) on delete cascade,
  wrapped_key     bytea not null,                  -- AES-GCM(HKDF(ECDH(owner_priv, audience_pub)), sender_key)
  iv              bytea not null,
  key_version     int  not null default 1,
  created_at      timestamptz not null default now(),
  primary key (conversation_id, owner_id, audience_id, key_version)
);

-- ============ messages ============
-- Payload trong ciphertext: {text?, attachments?[{path,fileKey,iv,name,size,mime}], reply_to?}
create table if not exists messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  sender_id       uuid not null references profiles(id),
  ciphertext      bytea not null,                  -- AES-GCM(sender_key, JSON payload)
  iv              bytea not null,                  -- 12 bytes random
  key_version     int  not null,                   -- version sender key của sender
  message_type    text not null default 'text'
                  check (message_type in ('text', 'system', 'file', 'call')),
  created_at      timestamptz not null default now(),
  edited_at       timestamptz,
  deleted_at      timestamptz                      -- soft delete → "tin nhắn đã xoá"
);

create index if not exists messages_conv_created_idx
  on messages (conversation_id, created_at desc);
create index if not exists messages_sender_idx on messages (sender_id);

-- ============ message_reactions ============
-- Emoji plaintext (metadata không nhạy cảm).
create table if not exists message_reactions (
  message_id uuid not null references messages(id) on delete cascade,
  user_id    uuid not null references profiles(id) on delete cascade,
  emoji      text not null,
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create index if not exists message_reactions_user_idx on message_reactions (user_id);

-- ============ call_logs ============
create table if not exists call_logs (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  caller_id       uuid not null references profiles(id),
  callee_id       uuid not null references profiles(id),
  media           text not null check (media in ('audio', 'video')),
  status          text not null
                  check (status in ('ringing', 'answered', 'declined', 'missed', 'failed')),
  started_at      timestamptz not null default now(),
  answered_at     timestamptz,
  ended_at        timestamptz                      -- duration = ended - answered
);

create index if not exists call_logs_conv_idx   on call_logs (conversation_id);
create index if not exists call_logs_caller_idx on call_logs (caller_id);
create index if not exists call_logs_callee_idx on call_logs (callee_id);

-- ============ push_subscriptions ============
create table if not exists push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references profiles(id) on delete cascade,
  endpoint     text not null unique,
  p256dh       text not null,
  auth         text not null,
  device_label text,
  last_used_at timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx on push_subscriptions (user_id);

-- ============ Service-role-only tables ============
-- RLS enable → deny mặc định; revoke từ authenticated/anon (chỉ API route +
-- service role được chạm). Xem checklist cuối docs/db-schema.md.

create table if not exists webauthn_credentials (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references profiles(id) on delete cascade,
  credential_id bytea not null unique,
  public_key    bytea not null,                    -- COSE
  counter       bigint not null default 0,
  transports    text[],
  device_name   text,
  last_used_at  timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists webauthn_credentials_user_idx on webauthn_credentials (user_id);

create table if not exists webauthn_challenges (
  challenge  text primary key,
  user_id    uuid not null references profiles(id) on delete cascade,
  type       text not null check (type in ('registration', 'authentication')),
  expires_at timestamptz not null                  -- TTL 5' — delete-on-use + cron dọn
);

create index if not exists webauthn_challenges_user_idx on webauthn_challenges (user_id);
create index if not exists webauthn_challenges_exp_idx   on webauthn_challenges (expires_at);

create table if not exists user_key_backups (
  user_id               uuid primary key references profiles(id) on delete cascade,
  encrypted_private_key bytea not null,
  iv                    bytea not null,
  wrap_method           text not null check (wrap_method in ('webauthn_prf', 'passphrase')),
  kdf_salt              bytea,
  credential_id         bytea,
  updated_at            timestamptz not null default now()
);

-- ============ RLS enable trên TẤT CẢ bảng ============
-- (policies ở 0002 / 0006 — ở đây chỉ bật để deny-by-default ngay từ đầu)
alter table profiles                  enable row level security;
alter table conversations             enable row level security;
alter table conversation_members      enable row level security;
alter table conversation_member_keys  enable row level security;
alter table messages                  enable row level security;
alter table message_reactions         enable row level security;
alter table call_logs                 enable row level security;
alter table push_subscriptions        enable row level security;
alter table webauthn_credentials      enable row level security;
alter table webauthn_challenges       enable row level security;
alter table user_key_backups          enable row level security;

-- Service-role-only: không grant cho authenticated/anon (RLS deny mặc định
-- nhưng revoke explicit cho chắc — phòng default grants).
revoke all on webauthn_credentials from authenticated, anon;
revoke all on webauthn_challenges  from authenticated, anon;
revoke all on user_key_backups     from authenticated, anon;

-- ============ FK indexes còn thiếu (Postgres không tự index fk) ============
create index if not exists conversations_created_by_idx   on conversations (created_by);
create index if not exists conversation_members_user_idx  on conversation_members (user_id);
create index if not exists cmk_owner_idx                  on conversation_member_keys (owner_id);
create index if not exists cmk_audience_idx               on conversation_member_keys (audience_id);

-- ============ Triggers ============

-- auth.users → profiles (username, display_name, avatar_* từ raw_user_meta_data).
-- Child accounts: pseudo-email {username}@child.internal, username bắt buộc có trong meta.
create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, username, display_name, avatar_emoji, avatar_bg)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data ->> 'username',
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'user_' || substr(new.id::text, 1, 8)
    ),
    new.raw_user_meta_data ->> 'display_name',
    new.raw_user_meta_data ->> 'avatar_emoji',
    new.raw_user_meta_data ->> 'avatar_bg'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- messages insert → conversations.last_message_at
create or replace function touch_conversation_last_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update conversations
     set last_message_at = new.created_at
   where id = new.conversation_id;
  return new;
end;
$$;

drop trigger if exists trg_messages_touch_conv on messages;
create trigger trg_messages_touch_conv
  after insert on messages
  for each row execute function touch_conversation_last_message();
