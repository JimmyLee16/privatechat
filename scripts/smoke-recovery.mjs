// Smoke test migration 0014 — multi-backup + key_reset_requests + approve/deny RPC.
// Chạy: node scripts/smoke-recovery.mjs  (đọc env từ .env.local)
// DB-level: WebAuthn ceremony không chạy được trong node — route logic được
// verify bằng code review; ở đây test schema/RLS/RPC/unique-index semantics.

import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const env = Object.fromEntries(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", ".env.local"),
    "utf8",
  )
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);
const URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE = env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!URL || !SERVICE || !ANON) {
  console.error("thiếu env");
  process.exit(1);
}

const admin = createClient(URL, SERVICE, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const ts = Date.now().toString(36);
const PASS = "Test#" + ts + "aA";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "✓" : "✗ FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

// ---------- fixtures ----------
async function mkUser(username, display, role) {
  const email = `${username}@privatechat.app`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASS,
    email_confirm: true,
    user_metadata: { username, display_name: display, role },
  });
  if (error) throw new Error(`createUser ${username}: ${error.message}`);
  return data.user.id;
}

const ids = {};
const clients = {};
try {
  ids.p1 = await mkUser(`p1_${ts}`, "Parent1", "parent");
  ids.p2 = await mkUser(`p2_${ts}`, "Parent2", "parent");
  ids.kid = await mkUser(`kid_${ts}`, "Kid", "child");
  ids.out = await mkUser(`out_${ts}`, "Outsider", "parent");

  const inviteCode = String(Math.floor(100000 + Math.random() * 900000));
  const { data: fam, error: famErr } = await admin
    .from("families")
    .insert({ created_by: ids.p1, invite_code: inviteCode, invite_expires_at: new Date(Date.now() + 3600e3).toISOString() })
    .select("id")
    .single();
  if (famErr) throw new Error(`families insert: ${famErr.message}`);
  const famId = fam.id;
  await admin.from("family_members").insert([
    { family_id: famId, user_id: ids.p1, role: "parent" },
    { family_id: famId, user_id: ids.p2, role: "parent" },
    { family_id: famId, user_id: ids.kid, role: "child" },
  ]);

  for (const k of Object.keys(ids)) {
    const c = createClient(URL, ANON, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const email = `${{ p1: "p1", p2: "p2", kid: "kid", out: "out" }[k]}_${ts}@privatechat.app`;
    const { error } = await c.auth.signInWithPassword({ email, password: PASS });
    if (error) throw new Error(`signIn ${k}: ${error.message}`);
    clients[k] = c;
  }

  // ---------- 1. multi-backup rows ----------
  const blob = "\\x" + "ab".repeat(100);
  const iv = "\\x" + "cd".repeat(12);
  const salt = "\\x" + "ef".repeat(32);
  const credA = "\\x" + "11".repeat(16);
  const credB = "\\x" + "22".repeat(16);
  await admin.from("user_key_backups").insert([
    { user_id: ids.kid, encrypted_private_key: blob, iv, wrap_method: "webauthn_prf", kdf_salt: salt, credential_id: credA },
    { user_id: ids.kid, encrypted_private_key: blob, iv, wrap_method: "webauthn_prf", kdf_salt: salt, credential_id: credB },
    { user_id: ids.kid, encrypted_private_key: blob, iv, wrap_method: "passphrase", kdf_salt: salt, credential_id: "\\x" },
  ]);
  const { data: all } = await admin.from("user_key_backups").select("credential_id").eq("user_id", ids.kid);
  check("3 backup rows cùng tồn tại (2 prf + 1 passphrase)", all.length === 3);

  // upsert cùng (user,cred) → chỉ đè row đó
  const blob2 = "\\x" + "99".repeat(100);
  await admin.from("user_key_backups").upsert(
    { user_id: ids.kid, encrypted_private_key: blob2, iv, wrap_method: "webauthn_prf", kdf_salt: salt, credential_id: credA },
    { onConflict: "user_id,credential_id" },
  );
  const { data: after } = await admin.from("user_key_backups").select("credential_id, encrypted_private_key").eq("user_id", ids.kid);
  const rowA = after.find((r) => r.credential_id === credA);
  check("upsert (user,cred) chỉ đè đúng row", after.length === 3 && rowA?.encrypted_private_key === blob2);

  // ---------- 2. key_reset_requests ----------
  // authenticated không insert trực tiếp được (không có insert policy)
  const ins = await clients.kid.from("key_reset_requests").insert({ user_id: ids.kid });
  check("client insert bị chặn (service-route only)", !!ins.error);

  // unique partial index: 1 active request
  await admin.from("key_reset_requests").insert({ user_id: ids.kid });
  const dup = await admin.from("key_reset_requests").insert({ user_id: ids.kid });
  check("unique index chặn request active thứ 2", !!dup.error);

  // RLS select: owner + co-family parent thấy; outsider không
  const own = await clients.kid.from("key_reset_requests").select("id").eq("user_id", ids.kid);
  const par = await clients.p1.from("key_reset_requests").select("id");
  const par2 = await clients.p2.from("key_reset_requests").select("id");
  const outsider = await clients.out.from("key_reset_requests").select("id");
  check("owner đọc request của mình", (own.data?.length ?? 0) === 1);
  check("parent cùng family đọc được (approve UI)", (par.data?.length ?? 0) === 1);
  check("co-parent cùng family cũng đọc được", (par2.data?.length ?? 0) === 1);
  check("outsider không đọc được", (outsider.data?.length ?? 0) === 0);

  // ---------- 3. approve/deny RPC gates ----------
  const { data: kidReq } = await admin
    .from("key_reset_requests").select("id").eq("user_id", ids.kid).eq("status", "pending").single();

  const outApprove = await clients.out.rpc("approve_key_reset", { p_req: kidReq.id });
  check("outsider approve bị chặn", !!outApprove.error);

  const kidApprove = await clients.kid.rpc("approve_key_reset", { p_req: kidReq.id });
  check("child (non-parent) approve bị chặn", !!kidApprove.error);

  const p2Approve = await clients.p2.rpc("approve_key_reset", { p_req: kidReq.id });
  const { data: afterAppr } = await admin.from("key_reset_requests").select("status, approver_id").eq("id", kidReq.id).single();
  check("co-parent approve OK", !p2Approve.error && afterAppr.status === "approved" && afterAppr.approver_id === ids.p2);

  const reApprove = await clients.p1.rpc("approve_key_reset", { p_req: kidReq.id });
  check("approve request không pending → lỗi", !!reApprove.error);

  // deny path — request mới cho outsider (parent tự xin reset, co-parent khác family không duyệt được)
  await admin.from("key_reset_requests").insert({ user_id: ids.p1 });
  const { data: p1Req } = await admin.from("key_reset_requests").select("id").eq("user_id", ids.p1).eq("status", "pending").single();
  const p2Deny = await clients.p2.rpc("deny_key_reset", { p_req: p1Req.id });
  const { data: afterDeny } = await admin.from("key_reset_requests").select("status").eq("id", p1Req.id).single();
  check("co-parent deny OK", !p2Deny.error && afterDeny.status === "denied");

  // cancelled/completed không chặn request mới (approved vẫn là active → phải
  // completed trước khi xin lại)
  await admin.from("key_reset_requests").update({ status: "completed" }).eq("id", kidReq.id);
  await admin.from("key_reset_requests").insert({ user_id: ids.kid });
  await admin.from("key_reset_requests").update({ status: "cancelled" }).eq("user_id", ids.kid).eq("status", "pending");
  const { error: newReq } = await admin.from("key_reset_requests").insert({ user_id: ids.kid });
  check("cancelled/completed không chặn request mới", !newReq);

  // ---------- 4. backups RLS vẫn deny-to-authenticated ----------
  const rls = await clients.kid.from("user_key_backups").select("user_id");
  check("user_key_backups vẫn service-role only", (rls.data?.length ?? 0) === 0);

  // ---------- 5. family_recovery_codes — secret không lộ qua client ----------
  await admin.from("family_recovery_codes").insert({
    family_id: famId,
    secret: "\\x" + "aa".repeat(20),
  });
  const parRead = await clients.p1.from("family_recovery_codes").select("secret");
  const kidRead = await clients.kid.from("family_recovery_codes").select("secret");
  check("parent KHÔNG đọc được secret qua client (service-role only)", (parRead.data?.length ?? 0) === 0);
  check("child KHÔNG đọc được secret qua client", (kidRead.data?.length ?? 0) === 0);
} finally {
  // ---------- cleanup ----------
  for (const u of Object.values(ids)) {
    await admin.auth.admin.deleteUser(u).catch(() => {});
  }
  try {
    await admin.from("families").delete().eq("created_by", ids.p1);
  } catch {}
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} pass / ${failed.length} fail`);
process.exit(failed.length ? 1 : 0);
