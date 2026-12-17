-- 0045_totp_vault.sql — M16 leftover: TOTP secret at-rest → Supabase Vault
--
-- Trước: family_recovery_codes.secret = bytea plaintext (0015). DB dump /
--   snapshot / table-level exfil lộ secret → sinh mã recovery TOTP hợp lệ
--   của mọi family (approve key-reset ngay, không cần cooldown 24h).
--
-- Sau: secret sống trong vault.secrets (at-rest encryption — pgsodium root
--   key giữ server-side, không nằm trong table dump). Bảng chỉ giữ
--   secret_ref (uuid → vault.secrets.id); cột `secret` wipe về '\x'.
--   Đọc/ghi qua 2 RPC security-definer service-only bên dưới — service_role
--   route vẫn lấy được plaintext (cần verify/generate), nhưng ai dump
--   bảng chỉ thấy uuid vô nghĩa.
--
-- DEGRADE AN TOÀN (portable):
--   • supabase_vault có sẵn trong catalog của Supabase hosted + CLI local
--     (`create extension supabase_vault` — không cần Dashboard). Môi trường
--     self-host thiếu ext → pg_available_extensions guard skip + warning,
--     giữ plaintext fallback — hành vi y như 0015, KHÔNG fail migration.
--   • plpgsql body không validate lúc CREATE FUNCTION → 2 RPC dưới tạo
--     được kể cả khi schema vault vắng; lỗi chỉ bắn khi GỌI vault path —
--     code app có fallback đọc/ghi cột `secret` legacy (lib/keys/totp.ts).
--   • Backfill per-row try/catch: row nào lỗi giữ plaintext, rows khác vẫn
--     migrate — không để 1 row hỏng chặn cả batch.
--
-- Bẫy 0040/0041: 2 function mới revoke EXECUTE tường minh, CHỈ service_role.

-- ============ (1) Extension — guarded ==================================
-- pg_available_extensions = catalog host cung cấp. Thiếu → skip (vault-less
-- env vẫn chạy plaintext). Lỗi create (vd role thiếu quyền) cũng chỉ warn.
do $$
begin
  if exists (select 1 from pg_available_extensions
             where name = 'supabase_vault') then
    begin
      execute 'create extension if not exists supabase_vault';
    exception when others then
      raise warning 'create extension supabase_vault lỗi (%): giữ plaintext fallback', sqlerrm;
    end;
  else
    raise warning 'supabase_vault không có trong pg_available_extensions — bỏ qua migrate TOTP secret (giữ plaintext fallback)';
  end if;
end $$;

-- ============ (2) secret_ref column =====================================
-- Nullable, KHÔNG FK tới vault.secrets — schema vault có thể vắng trên
-- vault-less env, FK tĩnh sẽ chặn migration. Quan hệ chỉ theo uuid value.
alter table public.family_recovery_codes
  add column if not exists secret_ref uuid;

-- ============ (3) Backfill plaintext → vault ============================
-- Chỉ chạy khi ext thật sự installed (tạo ở (1) hoặc có sẵn). Row migrate
-- xong: secret_ref=<vault id>, secret='\x' (empty bytea — cột NOT NULL nên
-- không null được; '\x' = wiped, get-RPC coi là "không có legacy").
do $$
declare
  r record;
  v_id uuid;
begin
  if not exists (select 1 from pg_extension
                 where extname = 'supabase_vault') then
    raise warning 'vault chưa bật — bỏ qua backfill, giữ plaintext';
    return;
  end if;

  for r in
    select family_id, secret
      from public.family_recovery_codes
     where secret_ref is null
       and octet_length(secret) > 0
  loop
    begin
      -- 1 secret/vault entry per family; name chỉ để admin đọc dashboard.
      select vault.create_secret(
               encode(r.secret, 'hex'),
               'family_totp:' || r.family_id::text,
               'PrivateChat family TOTP recovery secret')
        into v_id;
      update public.family_recovery_codes
         set secret_ref = v_id, secret = '\x'::bytea
       where family_id = r.family_id;
    exception when others then
      -- Row này giữ plaintext fallback — batch không fail.
      raise warning 'vault migrate family % lỗi: %', r.family_id, sqlerrm;
    end;
  end loop;
end $$;

-- ============ (4) RPC service-only: get / put ===========================
-- Lưu ý: vault.create_secret lưu TEXT → secret bytea encode hex trước khi
-- vào vault, decode hex khi đọc ra (round-trip bytea qua text an toàn).

-- Đọc: ưu tiên vault (secret_ref → decrypted_secrets), fallback cột
-- `secret` legacy (row chưa migrate / vault-less env). '\x' = đã wipe →
-- trả null bytea rỗng — caller coi là chưa có secret.
create or replace function public.pc_totp_secret_get(p_family uuid)
returns bytea
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref    uuid;
  v_legacy bytea;
  v_hex    text;
begin
  select secret_ref, secret into v_ref, v_legacy
    from public.family_recovery_codes
   where family_id = p_family;
  if not found then return null; end if;

  if v_ref is not null then
    -- Bảng/vault schema vắng → exception → caller (route) fallback đọc
    -- cột legacy trực tiếp. Không swallow ở đây để phân biệt "ref trỏ
    -- hụt" (v_hex null → rớt xuống legacy) với "vault chết" (lỗi hẳn).
    select decrypted_secret into v_hex
      from vault.decrypted_secrets
     where id = v_ref;
    if v_hex is not null then
      return decode(v_hex, 'hex');
    end if;
  end if;

  return v_legacy;
end $$;

-- Ghi: tạo vault secret mới + trỏ secret_ref + wipe cột legacy. Nguyên
-- atomic: exception rollback cả vault.create_secret — không row nửa vời.
-- Secret vault cũ (nếu rotate) thành orphan trong vault.secrets — chấp
-- nhận (dead secret không resolve được nữa; dọn thủ công nếu cần).
create or replace function public.pc_totp_secret_put(p_family uuid, p_secret bytea)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref uuid;
begin
  select vault.create_secret(
           encode(p_secret, 'hex'),
           'family_totp:' || p_family::text,
           'PrivateChat family TOTP recovery secret')
    into v_ref;
  insert into public.family_recovery_codes (family_id, secret, secret_ref)
  values (p_family, '\x'::bytea, v_ref)
  on conflict (family_id) do update
    set secret_ref = excluded.secret_ref,
        secret     = '\x'::bytea;
end $$;

-- Bẫy 0040/0041 — revoke tường minh, không trông chờ default privileges.
revoke execute on function public.pc_totp_secret_get(uuid)
  from anon, authenticated, public;
revoke execute on function public.pc_totp_secret_put(uuid, bytea)
  from anon, authenticated, public;
grant execute on function public.pc_totp_secret_get(uuid) to service_role;
grant execute on function public.pc_totp_secret_put(uuid, bytea)
  to service_role;

-- ============ Smoke checks (chạy tay sau migrate — không tự động) ======
-- S1 — vault có mặt (env hosted):
--   select extname from pg_extension where extname = 'supabase_vault';  -- 1 row
-- S2 — backfill: row cũ đã migrate:
--   select family_id, octet_length(secret) as legacy_len, secret_ref
--     from family_recovery_codes;
--   -- legacy_len = 0, secret_ref NOT NULL (row mới tạo sau sẽ tương tự)
--   select count(*) from vault.secrets
--     where name like 'family_totp:%';               -- = số family có secret
-- S3 — round-trip qua RPC (service role):
--   select pc_totp_secret_get('<family>');           -- bytea 20 bytes đúng
--   select (pc_totp_secret_get('<family>') =
--           (select decrypted_secret::bytea … ))     -- khớp decrypted_secrets
-- S4 — privilege (bẫy 0040/0041):
--   select has_function_privilege('anon',
--     'public.pc_totp_secret_get(uuid)','EXECUTE');  -- false
--   select has_function_privilege('authenticated',
--     'public.pc_totp_secret_get(uuid)','EXECUTE');  -- false
--   select has_function_privilege('service_role',
--     'public.pc_totp_secret_get(uuid)','EXECUTE');  -- true
--   -- tương tự pc_totp_secret_put(uuid,bytea)
-- S5 — e2e: GET /api/family/recovery-code trả code (lazy-gen lần đầu ghi
--   qua vault — check secret_ref NOT NULL, secret len=0);
--   POST /api/keys/reset-request + code đó → approved ngay.
-- S6 — vault-less env (self-host thiếu ext): migration warn + pass; routes
--   fallback plaintext cột secret — flow y hệt 0015.
