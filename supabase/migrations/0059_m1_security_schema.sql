-- 0059_m1_security_schema.sql — M1-PR1 additive security schema
-- Roadmap: docs/rfc/001-implementation-roadmap.md §4. QA: scripts/qa/m1-security-schema.sql.
-- KHÔNG apply trực tiếp từ lane lên remote; coordinator apply sau review.
--
-- Scope additive: account security state, current device certificate record,
-- backup v3 metadata/ciphertext rows. Không tạo prekey tables (M2-PR1), không
-- tạo message envelope tables/guarded send path (M3), không đổi legacy backup API.
--
-- Quyết định schema:
--   * Canonical AIK public key nằm ở account_security_state.active_aik_public_key,
--     không thêm profiles.identity_sign_public_key ở PR này. Rotation/activation
--     RPC thuộc M1-PR4/M1-PR5, không qua direct profile update.
--   * crypto_devices giữ certificate hiện tại + mirror fields cho indexing/policy.
--     certificate_payload là public integrity object, không phải secret.
--     Append-only transparency/history log là scope RFC004/M5.
--   * cert_serial và aik_epoch không lùi; revoked/superseded là terminal.
--   * recovery_backups tách payload_version/envelope_version/account_key_epoch
--     theo RFC005 §10.1. Server chỉ lưu opaque ciphertext, không parse plaintext.
--   * Không có client policies: authenticated/anon bị revoke; service_role routes
--     và security-definer owner functions là boundary duy nhất.
--
-- Cleanup compatibility:
--   * execute_key_reset và pc_account_delete_public_data được replace để wipe
--     rows v3 cùng transaction với legacy reset/deletion; signatures không đổi.
--   * delete_webauthn_credential chưa đếm recovery_backups làm recovery channel
--     vì chưa có API tạo rows v3. M1-PR4 phải cập nhật guard trước khi mở writes.

-- ============ 1. account_security_state =======================================
create table if not exists public.account_security_state (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  account_key_epoch integer not null default 0 check (account_key_epoch >= 0),
  active_aik_public_key jsonb,
  backup_schema_min integer not null default 2
    check (backup_schema_min between 1 and 3),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint account_security_epoch_key_coherent check (
    (account_key_epoch = 0 and active_aik_public_key is null)
    or (account_key_epoch > 0 and jsonb_typeof(active_aik_public_key) = 'object')
  )
);

comment on table public.account_security_state is
  'M1 account crypto control state. Service-role only; epoch/backup schema monotonic.';
comment on column public.account_security_state.account_key_epoch is
  'Monotonic AIK/account-control epoch. 0 means chưa publish AIK; chỉ được tăng.';
comment on column public.account_security_state.active_aik_public_key is
  'Canonical active AIK public JWK (public integrity metadata, not secret).';

create or replace function public.pc_account_security_state_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.user_id <> old.user_id then
    raise exception 'account_security_immutable_user';
  end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'account_security_created_immutable';
  end if;
  if new.account_key_epoch < old.account_key_epoch then
    raise exception 'account_security_epoch_rollback';
  end if;
  if new.account_key_epoch > old.account_key_epoch
     and new.active_aik_public_key is not distinct from old.active_aik_public_key then
    raise exception 'account_security_aik_rotation_required';
  end if;
  if new.backup_schema_min < old.backup_schema_min then
    raise exception 'account_security_schema_rollback';
  end if;
  if new.account_key_epoch = old.account_key_epoch
     and new.active_aik_public_key is distinct from old.active_aik_public_key then
    raise exception 'account_security_aik_same_epoch_mutation';
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function public.pc_account_security_state_guard()
  from public, anon, authenticated;
grant execute on function public.pc_account_security_state_guard() to service_role;

drop trigger if exists trg_account_security_state_guard on public.account_security_state;
create trigger trg_account_security_state_guard
  before update on public.account_security_state
  for each row execute function public.pc_account_security_state_guard();

-- ============ 2. crypto_devices + current device certificate ==================
create table if not exists public.crypto_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  device_label text check (device_label is null or char_length(device_label) <= 120),
  platform text check (platform is null or char_length(platform) <= 80),
  enrollment_method text not null check (enrollment_method in (
    'first_bootstrap', 'trusted_device', 'backup_restore',
    'family_assisted', 'legacy_migration'
  )),
  suite text not null check (suite = 'pc-dr-p256-v1'),
  agreement_public_key jsonb not null check (jsonb_typeof(agreement_public_key) = 'object'),
  signing_public_key jsonb not null check (jsonb_typeof(signing_public_key) = 'object'),
  certificate_payload jsonb not null check (jsonb_typeof(certificate_payload) = 'object'),
  certificate_signature bytea not null check (octet_length(certificate_signature) = 64),
  aik_epoch integer not null check (aik_epoch > 0),
  cert_serial integer not null check (cert_serial > 0),
  cert_created_at_unix bigint not null check (cert_created_at_unix > 0),
  cert_expires_at_unix bigint not null check (cert_expires_at_unix > 0),
  status text not null default 'active'
    check (status in ('active', 'revoked', 'superseded')),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  -- Bare uuid cố ý không FK: cascade/set-null sẽ phá mass-delete/reset paths và
  -- trigger immutability; service RPC chịu trách nhiệm ghi đúng revoking device.
  revoked_by_device_id uuid,
  revocation_reason text check (
    revocation_reason is null or char_length(revocation_reason) <= 200
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crypto_devices_cert_lifetime_valid check (cert_expires_at_unix > cert_created_at_unix),
  constraint crypto_devices_agreement_public_key_unique unique (agreement_public_key),
  constraint crypto_devices_signing_public_key_unique unique (signing_public_key),
  constraint crypto_devices_revocation_coherent check (
    (status = 'revoked' and revoked_at is not null)
    or (status <> 'revoked' and revoked_at is null
        and revoked_by_device_id is null and revocation_reason is null)
  )
);

comment on table public.crypto_devices is
  'M1 per-device public key/certificate registry. No device private keys or session state.';
comment on column public.crypto_devices.certificate_payload is
  'Canonical semantic payload của device cert v1; client canonicalize lại trước khi verify.';
comment on column public.crypto_devices.certificate_signature is
  'ECDSA P-256/SHA-256 P1363 r||s signature (64 bytes) của AIK trên device cert.';

create index if not exists crypto_devices_user_status_idx
  on public.crypto_devices (user_id, status);
create index if not exists crypto_devices_expiry_idx
  on public.crypto_devices (cert_expires_at_unix) where status = 'active';

-- Mirror fields phải khớp scalar/key material trong certificate payload.
-- Strict schema/canonical encoding/ECDSA verify vẫn thuộc TypeScript primitive
-- lib/crypto/device-cert.ts + service RPC; SQL guard chỉ chống mirror lệch payload.
create or replace function public.pc_crypto_device_cert_shape()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.certificate_payload->>'v' is distinct from '1' then
    raise exception 'crypto_device_cert_version_invalid';
  end if;
  if new.certificate_payload->>'suite' is distinct from new.suite then
    raise exception 'crypto_device_cert_suite_mismatch';
  end if;
  if new.certificate_payload->>'account' is distinct from new.user_id::text then
    raise exception 'crypto_device_cert_account_mismatch';
  end if;
  if new.certificate_payload->>'device' is distinct from new.id::text then
    raise exception 'crypto_device_cert_device_mismatch';
  end if;
  if new.certificate_payload->>'aik_epoch' is distinct from new.aik_epoch::text then
    raise exception 'crypto_device_cert_epoch_mismatch';
  end if;
  if new.certificate_payload->>'cert_serial' is distinct from new.cert_serial::text then
    raise exception 'crypto_device_cert_serial_mismatch';
  end if;
  if new.certificate_payload->>'created_at' is distinct from new.cert_created_at_unix::text then
    raise exception 'crypto_device_cert_created_mismatch';
  end if;
  if new.certificate_payload->>'expires_at' is distinct from new.cert_expires_at_unix::text then
    raise exception 'crypto_device_cert_expiry_mismatch';
  end if;
  if new.certificate_payload->'dak' is distinct from new.agreement_public_key then
    raise exception 'crypto_device_cert_dak_mismatch';
  end if;
  if new.certificate_payload->'dsk' is distinct from new.signing_public_key then
    raise exception 'crypto_device_cert_dsk_mismatch';
  end if;
  if jsonb_typeof(new.certificate_payload->'capabilities') <> 'array' then
    raise exception 'crypto_device_cert_capabilities_invalid';
  end if;
  return new;
end
$$;
revoke all on function public.pc_crypto_device_cert_shape()
  from public, anon, authenticated;
grant execute on function public.pc_crypto_device_cert_shape() to service_role;

create or replace function public.pc_crypto_devices_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'active' then
      raise exception 'crypto_device_initial_status_invalid';
    end if;
  else
    if new.id <> old.id or new.user_id <> old.user_id then
      raise exception 'crypto_device_immutable_identity';
    end if;
    if new.created_at is distinct from old.created_at then
      raise exception 'crypto_device_created_immutable';
    end if;
    if new.aik_epoch < old.aik_epoch then
      raise exception 'crypto_device_epoch_rollback';
    end if;
    if new.cert_serial < old.cert_serial then
      raise exception 'crypto_device_serial_rollback';
    end if;
    if new.cert_serial = old.cert_serial
       and (new.certificate_payload is distinct from old.certificate_payload
         or new.certificate_signature is distinct from old.certificate_signature
         or new.agreement_public_key is distinct from old.agreement_public_key
         or new.signing_public_key is distinct from old.signing_public_key
         or new.cert_created_at_unix is distinct from old.cert_created_at_unix
         or new.cert_expires_at_unix is distinct from old.cert_expires_at_unix) then
      raise exception 'crypto_device_cert_same_serial_mutation';
    end if;
    if old.status in ('revoked', 'superseded') and new.status <> old.status then
      raise exception 'crypto_device_terminal_status';
    end if;
    if old.status in ('revoked', 'superseded')
       and (new.aik_epoch is distinct from old.aik_epoch
         or new.cert_serial is distinct from old.cert_serial
         or new.certificate_payload is distinct from old.certificate_payload
         or new.certificate_signature is distinct from old.certificate_signature
         or new.agreement_public_key is distinct from old.agreement_public_key
         or new.signing_public_key is distinct from old.signing_public_key
         or new.cert_created_at_unix is distinct from old.cert_created_at_unix
         or new.cert_expires_at_unix is distinct from old.cert_expires_at_unix
         or new.enrollment_method is distinct from old.enrollment_method
         or new.device_label is distinct from old.device_label
         or new.platform is distinct from old.platform
         or new.suite is distinct from old.suite
         or new.last_seen_at is distinct from old.last_seen_at) then
      raise exception 'crypto_device_terminal_material_immutable';
    end if;
    if old.status = 'revoked'
       and (new.revoked_at is distinct from old.revoked_at
         or new.revoked_by_device_id is distinct from old.revoked_by_device_id
         or new.revocation_reason is distinct from old.revocation_reason) then
      raise exception 'crypto_device_revocation_immutable';
    end if;
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function public.pc_crypto_devices_guard()
  from public, anon, authenticated;
grant execute on function public.pc_crypto_devices_guard() to service_role;

drop trigger if exists trg_crypto_device_cert_shape on public.crypto_devices;
create trigger trg_crypto_device_cert_shape
  before insert or update on public.crypto_devices
  for each row execute function public.pc_crypto_device_cert_shape();
drop trigger if exists trg_crypto_devices_guard on public.crypto_devices;
create trigger trg_crypto_devices_guard
  before insert or update on public.crypto_devices
  for each row execute function public.pc_crypto_devices_guard();

-- ============ 3. recovery_backups (v3 metadata + opaque ciphertext) ============
create table if not exists public.recovery_backups (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  account_key_epoch integer not null check (account_key_epoch > 0),
  payload_version smallint not null default 3 check (payload_version = 3),
  envelope_version smallint not null default 3 check (envelope_version = 3),
  suite text not null default 'pc-acct-v1' check (suite = 'pc-acct-v1'),
  wrap_method text not null check (wrap_method in ('webauthn_prf', 'passphrase')),
  credential_id bytea,
  kdf_salt bytea not null check (octet_length(kdf_salt) = 32),
  kdf_iterations integer check (
    kdf_iterations is null or kdf_iterations between 600000 and 10000000
  ),
  ciphertext bytea not null check (
    octet_length(ciphertext) between 1 and 8208 -- plaintext cap 8192 + GCM tag 16
  ),
  iv bytea not null check (octet_length(iv) = 12),
  status text not null default 'pending' check (status in ('pending', 'active')),
  -- Bare uuid cố ý không FK: ON DELETE SET NULL sẽ chạy UPDATE và bị immutability
  -- trigger reject trong reset/delete mass-wipe. Service RPC M1-PR4 maintain chain.
  replaces_backup_id uuid,
  pending_expires_at timestamptz default now() + interval '24 hours',
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint recovery_backups_wrap_params_coherent check (
    (wrap_method = 'webauthn_prf' and credential_id is not null and kdf_iterations is null)
    or (wrap_method = 'passphrase' and credential_id is null and kdf_iterations is not null)
  ),
  constraint recovery_backups_status_coherent check (
    (status = 'pending' and activated_at is null and pending_expires_at is not null)
    or (status = 'active' and activated_at is not null)
  )
);

comment on table public.recovery_backups is
  'M1 backup v3 wrapped opaque ciphertext metadata. Service-role only; plaintext never server-side.';
comment on column public.recovery_backups.id is
  'Client-generated backup id bound vào AAD PCBACKUP03; canonical uuid do Postgres type enforce.';
comment on column public.recovery_backups.envelope_version is
  'Outer wrap/KDF envelope version (PCBACKUP03), tách plaintext payload_version và account epoch.';

create index if not exists recovery_backups_user_status_idx
  on public.recovery_backups (user_id, status);
create index if not exists recovery_backups_user_epoch_idx
  on public.recovery_backups (user_id, account_key_epoch);
create index if not exists recovery_backups_pending_gc_idx
  on public.recovery_backups (pending_expires_at) where status = 'pending';

-- Ciphertext/wrap/AAD metadata immutable. Safe write protocol chỉ cho phép
-- pending → active; superseded rows bị hard-delete bởi RPC ở M1-PR4.
create or replace function public.pc_recovery_backups_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending' then
      raise exception 'recovery_backup_initial_status_invalid';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if new.id <> old.id
     or new.user_id is distinct from old.user_id
     or new.account_key_epoch is distinct from old.account_key_epoch
     or new.payload_version is distinct from old.payload_version
     or new.envelope_version is distinct from old.envelope_version
     or new.suite is distinct from old.suite
     or new.wrap_method is distinct from old.wrap_method
     or new.credential_id is distinct from old.credential_id
     or new.kdf_salt is distinct from old.kdf_salt
     or new.kdf_iterations is distinct from old.kdf_iterations
     or new.ciphertext is distinct from old.ciphertext
     or new.iv is distinct from old.iv
     or new.replaces_backup_id is distinct from old.replaces_backup_id
     or new.created_at is distinct from old.created_at then
    raise exception 'recovery_backup_immutable_material';
  end if;

  if old.status = 'active' and new.status <> 'active' then
    raise exception 'recovery_backup_active_immutable';
  end if;
  if old.status = 'pending' and new.status not in ('pending', 'active') then
    raise exception 'recovery_backup_status_invalid';
  end if;

  if new.status = 'pending'
     and (new.pending_expires_at is distinct from old.pending_expires_at
       or new.activated_at is not null) then
    raise exception 'recovery_backup_pending_timing_immutable';
  end if;
  if old.status = 'active'
     and (new.activated_at is distinct from old.activated_at
       or new.pending_expires_at is distinct from old.pending_expires_at) then
    raise exception 'recovery_backup_active_timing_immutable';
  end if;

  if old.status = 'pending' and new.status = 'active' then
    new.activated_at := now();
    new.pending_expires_at := null;
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function public.pc_recovery_backups_guard()
  from public, anon, authenticated;
grant execute on function public.pc_recovery_backups_guard() to service_role;

drop trigger if exists trg_recovery_backups_guard on public.recovery_backups;
create trigger trg_recovery_backups_guard
  before insert or update on public.recovery_backups
  for each row execute function public.pc_recovery_backups_guard();

-- ============ 4. RLS/grants — zero client policies ============================
alter table public.account_security_state enable row level security;
alter table public.account_security_state force row level security;
alter table public.crypto_devices enable row level security;
alter table public.crypto_devices force row level security;
alter table public.recovery_backups enable row level security;
alter table public.recovery_backups force row level security;

revoke all on public.account_security_state from public, anon, authenticated;
revoke all on public.crypto_devices from public, anon, authenticated;
revoke all on public.recovery_backups from public, anon, authenticated;

grant select, insert, update, delete on public.account_security_state to service_role;
grant select, insert, update, delete on public.crypto_devices to service_role;
grant select, insert, update, delete on public.recovery_backups to service_role;


-- ============ 5. Legacy reset compatibility ==================================
-- Signature/result shape giữ nguyên; chỉ mở rộng wipe trong cùng transaction.
create or replace function public.execute_key_reset(
  p_request_id uuid,
  p_user_id uuid
)
returns table(
  request_status text,
  did_execute boolean,
  revocation_pending boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.key_reset_requests%rowtype;
  v_is_child boolean;
begin
  if p_user_id is null then
    raise exception 'no_request';
  end if;

  -- Cùng lock key với delete_webauthn_credential: reset và revoke credential
  -- không xen nhau giữa count/delete.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 470047));

  select * into v_req
    from public.key_reset_requests
   where id = p_request_id
   for update;

  if not found or v_req.user_id <> p_user_id then
    raise exception 'no_request';
  end if;

  -- Retry sau khi DB commit nhưng Auth revoke lỗi/mất response: KHÔNG wipe
  -- lần hai; trả revocation_pending để route tiếp tục đúng bước còn lại.
  if v_req.status = 'completed' then
    return query select v_req.status, false, v_req.revocation_pending;
    return;
  end if;

  if v_req.status not in ('pending', 'approved') then
    raise exception 'no_request';
  end if;

  if v_req.status = 'pending' then
    select exists (
      select 1 from public.family_members
       where user_id = p_user_id and role = 'child'
    ) into v_is_child;

    -- Child không được tự qua cooldown; chỉ approved mới execute được.
    if v_is_child then
      raise exception 'parent_approval_required';
    end if;

    -- Parent / family_member / unlinked mới được dùng cooldown.
    if now() < v_req.ready_at then
      raise exception 'cooldown';
    end if;
  end if;

  delete from public.recovery_backups where user_id = p_user_id;
  delete from public.crypto_devices where user_id = p_user_id;
  delete from public.account_security_state where user_id = p_user_id;
  delete from public.user_key_backups where user_id = p_user_id;
  delete from public.webauthn_credentials where user_id = p_user_id;

  -- Conditional transition + row lock: race execute chỉ một caller làm bước
  -- destructive. Caller thua đọc status completed ở nhánh idempotent phía trên.
  update public.key_reset_requests
     set status = 'completed',
         resolved_at = now(),
         revocation_pending = true,
         sessions_revoked_at = null
   where id = p_request_id
     and user_id = p_user_id
     and status in ('pending', 'approved');

  if not found then
    raise exception 'reset_state_conflict';
  end if;

  return query select 'completed'::text, true, true;
end
$$;

revoke execute on function public.execute_key_reset(uuid, uuid)
  from anon, authenticated, public;
grant execute on function public.execute_key_reset(uuid, uuid)
  to service_role;

-- ============ 6. Account deletion compatibility ==============================
-- New rows cũng cascade qua profiles ở delete_user cuối cùng, nhưng cleanup
-- database-stage xoá explicit để failure sau đó không để backup/device metadata sót lại.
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
  delete from public.recovery_backups where user_id = v_uid;
  delete from public.crypto_devices where user_id = v_uid;
  delete from public.account_security_state where user_id = v_uid;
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

-- ============ 7. Schema smoke assertions =====================================
do $$
begin
  if not exists (
    select 1 from pg_tables
     where schemaname = 'public' and tablename = 'account_security_state'
  ) or not exists (
    select 1 from pg_tables
     where schemaname = 'public' and tablename = 'crypto_devices'
  ) or not exists (
    select 1 from pg_tables
     where schemaname = 'public' and tablename = 'recovery_backups'
  ) then
    raise exception 'm1_security_schema_missing_table';
  end if;

  if exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename in ('account_security_state', 'crypto_devices', 'recovery_backups')
  ) then
    raise exception 'm1_security_schema_unexpected_client_policy';
  end if;

  if (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname in ('account_security_state', 'crypto_devices', 'recovery_backups')
         and c.relrowsecurity and c.relforcerowsecurity) <> 3 then
    raise exception 'm1_security_schema_rls_not_forced';
  end if;

  if has_table_privilege('authenticated', 'public.account_security_state', 'SELECT')
     or has_table_privilege('authenticated', 'public.crypto_devices', 'SELECT')
     or has_table_privilege('anon', 'public.recovery_backups', 'SELECT')
     or not has_table_privilege('service_role', 'public.account_security_state', 'INSERT')
     or not has_table_privilege('service_role', 'public.crypto_devices', 'UPDATE')
     or not has_table_privilege('service_role', 'public.recovery_backups', 'DELETE') then
    raise exception 'm1_security_schema_grant_mismatch';
  end if;
end
$$;
