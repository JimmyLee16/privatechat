-- 0014 — Backup per-credential + key reset requests (recovery escape hatch).
--
-- user_key_backups: PK (user_id) → (user_id, credential_id).
--   • webauthn_prf rows: credential_id = cred bọc nó — mỗi device 1 wrap riêng
--     (enroll device mới KHÔNG đè device cũ nữa — fix multi-device overwrite).
--   • passphrase row: credential_id = '\x' sentinel — tồn tại song song với
--     prf rows (kênh dự phòng thật, không còn mutually-exclusive).
--
-- key_reset_requests: yêu cầu đặt lại identity (mất device / lockout).
--   Gate: parent duyệt (cùng family) | family_code | cooldown 24h (parent).
--   Reset = wipe credentials+backups + keygen mới — tin cũ locked (E2E).
--   Select cho owner + parent cùng family; mọi ghi qua RPC/service route.

-- ============ user_key_backups: PK → (user_id, credential_id) ============
alter table user_key_backups drop constraint user_key_backups_pkey;
alter table user_key_backups alter column credential_id set default '\x';
update user_key_backups set credential_id = '\x' where credential_id is null;
alter table user_key_backups alter column credential_id set not null;
alter table user_key_backups add primary key (user_id, credential_id);

-- ============ key_reset_requests ============
create table if not exists key_reset_requests (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references profiles(id) on delete cascade,
  status       text not null default 'pending'
               check (status in ('pending','approved','denied','cancelled','completed')),
  requested_at timestamptz not null default now(),
  ready_at     timestamptz not null default now() + interval '24 hours',
  approver_id  uuid references profiles(id),
  resolved_at  timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists krr_user_idx on key_reset_requests (user_id, status);

-- 1 request active/user (partial unique)
create unique index if not exists krr_one_active
  on key_reset_requests (user_id) where status in ('pending','approved');

alter table key_reset_requests enable row level security;

-- Owner đọc request của mình; parent cùng family đọc request của con/co-parent
-- (fm1 = caller là parent trong family; fm2 = requester cùng family đó).
create policy krr_select on key_reset_requests
  for select to authenticated using (
    user_id = auth.uid()
    or exists (
      select 1 from family_members fm1
      join family_members fm2 on fm2.family_id = fm1.family_id
      where fm1.user_id = auth.uid()
        and fm1.role = 'parent'
        and fm2.user_id = key_reset_requests.user_id
    )
  );
-- Không insert/update/delete trực tiếp — RPC/security-definer + service role.

-- ============ approve / deny RPC ============
-- Parent duyệt request của member cùng family (con mất máy → ba mẹ duyệt →
-- con tạo khoá mới ngay, khỏi chờ cooldown 24h).
create or replace function approve_key_reset(p_req uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req record;
  v_ok boolean;
begin
  select * into v_req from key_reset_requests where id = p_req;
  if not found then raise exception 'not_found'; end if;
  if v_req.status <> 'pending' then raise exception 'not_pending'; end if;

  select exists (
    select 1 from family_members fm1
    join family_members fm2 on fm2.family_id = fm1.family_id
    where fm1.user_id = auth.uid() and fm1.role = 'parent'
      and fm2.user_id = v_req.user_id
  ) into v_ok;
  if not v_ok then raise exception 'not_family_parent'; end if;

  update key_reset_requests
    set status = 'approved', approver_id = auth.uid(), resolved_at = now()
    where id = p_req;
end;
$$;

create or replace function deny_key_reset(p_req uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req record;
  v_ok boolean;
begin
  select * into v_req from key_reset_requests where id = p_req;
  if not found then raise exception 'not_found'; end if;
  if v_req.status <> 'pending' then raise exception 'not_pending'; end if;

  select exists (
    select 1 from family_members fm1
    join family_members fm2 on fm2.family_id = fm1.family_id
    where fm1.user_id = auth.uid() and fm1.role = 'parent'
      and fm2.user_id = v_req.user_id
  ) into v_ok;
  if not v_ok then raise exception 'not_family_parent'; end if;

  update key_reset_requests
    set status = 'denied', approver_id = auth.uid(), resolved_at = now()
    where id = p_req;
end;
$$;

grant execute on function approve_key_reset(uuid) to authenticated;
grant execute on function deny_key_reset(uuid) to authenticated;
