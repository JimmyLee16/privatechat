-- 0015 — Mã khôi phục gia đình TOTP (RFC 6238, step 90s).
-- family_recovery_codes: 1 secret/family — secret KHÔNG BAO GIỜ rời server
-- (RLS deny toàn bộ authenticated; mọi đọc/ghi qua service-role routes).
-- fail_count/fail_step: rate-limit verify — >10 sai trong 1 window 90s →
-- khoá tới khi sang step mới (brute-force 6 số trên serverless chỉ chặn
-- được bằng counter DB, không có in-memory state).

create table if not exists family_recovery_codes (
  family_id  uuid primary key references families(id) on delete cascade,
  secret     bytea not null,
  fail_count int not null default 0,
  fail_step  bigint not null default 0,
  created_at timestamptz not null default now()
);

alter table family_recovery_codes enable row level security;
-- Không tạo policy nào → authenticated deny-all. Service role bypass RLS.
