-- 0005_family.sql — family layer (docs/db-schema.md §0005)
-- families, family_members, approved_contacts, contact_requests, child_controls

-- ============ families ============
create table if not exists families (
  id                uuid primary key default gen_random_uuid(),
  name              text,
  invite_code       text unique,                  -- 6 số, TTL, rotate được
  invite_expires_at timestamptz,
  created_by        uuid references profiles(id),
  created_at        timestamptz not null default now()
);

create index if not exists families_created_by_idx on families (created_by);

-- ============ family_members ============
create table if not exists family_members (
  family_id uuid not null references families(id) on delete cascade,
  user_id   uuid not null references profiles(id) on delete cascade,
  role      text not null check (role in ('parent', 'child')),
  added_at  timestamptz not null default now(),
  primary key (family_id, user_id)
);

create index if not exists family_members_user_idx on family_members (user_id);

-- ============ approved_contacts ============
create table if not exists approved_contacts (
  child_id    uuid not null references profiles(id) on delete cascade,
  contact_id  uuid not null references profiles(id) on delete cascade,
  approved_by uuid references profiles(id),
  created_at  timestamptz not null default now(),
  primary key (child_id, contact_id)
);

create index if not exists approved_contacts_contact_idx on approved_contacts (contact_id);

-- ============ contact_requests ============
-- conversation_id null = DM request, set = group invite
create table if not exists contact_requests (
  id              uuid primary key default gen_random_uuid(),
  child_id        uuid not null references profiles(id) on delete cascade,
  contact_id      uuid not null references profiles(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete cascade,
  status          text not null default 'pending'
                  check (status in ('pending', 'approved', 'denied')),
  requested_at    timestamptz not null default now(),
  decided_at      timestamptz,
  decided_by      uuid references profiles(id)
);

create index if not exists contact_requests_child_idx   on contact_requests (child_id);
create index if not exists contact_requests_contact_idx on contact_requests (contact_id);
create index if not exists contact_requests_status_idx  on contact_requests (status)
  where status = 'pending';

-- ============ child_controls ============
create table if not exists child_controls (
  child_id                uuid primary key references profiles(id) on delete cascade,
  show_monitoring_banner  boolean not null default true,   -- banner 👁 ở UI con
  calls_enabled           boolean not null default true,   -- tắt → nút call ẩn + auto-decline
  quiet_hours_enabled     boolean not null default false,
  quiet_from              time,                            -- vd 21:00
  quiet_to                time,                            -- vd 06:00 (qua đêm)
  quiet_timezone          text not null default 'Asia/Ho_Chi_Minh',
  updated_by              uuid references profiles(id),    -- audit
  updated_at              timestamptz not null default now()
);

-- ============ RLS enable (deny mặc định — policies ở 0006) ============
alter table families          enable row level security;
alter table family_members    enable row level security;
alter table approved_contacts enable row level security;
alter table contact_requests  enable row level security;
alter table child_controls    enable row level security;

-- ============ Realtime publication: contact_requests → notify parent ============
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'contact_requests') then
    alter publication supabase_realtime add table contact_requests;
  end if;
end $$;

-- child_controls.updated_at audit (updated_by set bởi caller/API)
create or replace function touch_child_controls()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_child_controls_touch on child_controls;
create trigger trg_child_controls_touch
  before update on child_controls
  for each row execute function touch_child_controls();
