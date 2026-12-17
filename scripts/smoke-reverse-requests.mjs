// Smoke test migration 0029 — reverse/two-way contact requests + RPC
// request_group_member. Ma trận T1–T6 (docs/supervision-fix-plan.md §2.4).
// Chạy: node scripts/smoke-reverse-requests.mjs  (đọc env từ .env.local)
// DB-level: approve/reject là Next API route — không gọi được từ node; các
// bước SQL của route (approve: set status + upsert member + đếm pending mới
// clear flag; reject: deny + mirror-deny) được mô phỏng đúng thứ tự. Route
// logic được verify bằng code review — như smoke-recovery.mjs.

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

async function mkUser(username, display) {
  const email = `${username}@privatechat.app`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASS,
    email_confirm: true,
    user_metadata: { username, display_name: display },
  });
  if (error) throw new Error(`createUser ${username}: ${error.message}`);
  return data.user.id;
}

const ids = {};
const clients = {};
const convIds = [];
let famA = null;
let famB = null;

async function signIn(k, username) {
  const c = createClient(URL, ANON, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await c.auth.signInWithPassword({
    email: `${username}@privatechat.app`,
    password: PASS,
  });
  if (error) throw new Error(`signIn ${k}: ${error.message}`);
  clients[k] = c;
}

function rpcDM(k, peer) {
  return clients[k].rpc("get_or_create_dm", { p_peer: peer });
}

async function convState(id) {
  const { data } = await admin
    .from("conversations")
    .select("approval_pending")
    .eq("id", id)
    .maybeSingle();
  return data;
}
async function members(id) {
  const { data } = await admin
    .from("conversation_members")
    .select("user_id, role")
    .eq("conversation_id", id);
  return data ?? [];
}
async function reqs(conv) {
  const { data } = await admin
    .from("contact_requests")
    .select("id, child_id, contact_id, status, decided_by")
    .eq("conversation_id", conv);
  return data ?? [];
}

try {
  // ---------- fixtures ----------
  ids.p1 = await mkUser(`p1_${ts}`, "ParentA1");
  ids.kidA = await mkUser(`kida_${ts}`, "KidA");
  ids.q1 = await mkUser(`q1_${ts}`, "ParentB1");
  ids.kidB = await mkUser(`kidb_${ts}`, "KidB");
  ids.kidB2 = await mkUser(`kidb2_${ts}`, "KidB2");
  ids.out1 = await mkUser(`out1_${ts}`, "Outsider1");
  ids.out2 = await mkUser(`out2_${ts}`, "Outsider2");

  const mkFam = async (creator, membersRows) => {
    const { data: fam, error } = await admin
      .from("families")
      .insert({
        created_by: creator,
        invite_code: String(Math.floor(100000 + Math.random() * 900000)),
        invite_expires_at: new Date(Date.now() + 3600e3).toISOString(),
      })
      .select("id")
      .single();
    if (error) throw new Error("families insert: " + error.message);
    await admin.from("family_members").insert(membersRows(fam.id));
    return fam.id;
  };
  famA = await mkFam(ids.p1, (fid) => [
    { family_id: fid, user_id: ids.p1, role: "parent" },
    { family_id: fid, user_id: ids.kidA, role: "child" },
  ]);
  famB = await mkFam(ids.q1, (fid) => [
    { family_id: fid, user_id: ids.q1, role: "parent" },
    { family_id: fid, user_id: ids.kidB, role: "child" },
    { family_id: fid, user_id: ids.kidB2, role: "child" },
  ]);

  for (const [k, u] of Object.entries({
    p1: `p1_${ts}`,
    kidA: `kida_${ts}`,
    q1: `q1_${ts}`,
    kidB: `kidb_${ts}`,
    kidB2: `kidb2_${ts}`,
    out1: `out1_${ts}`,
    out2: `out2_${ts}`,
  })) {
    await signIn(k, u);
  }

  // ---------- T1: kidA → out1 (child → adult; giữ hành vi 0022) ----------
  const t1 = await rpcDM("kidA", ids.out1);
  check("T1 rpc child→adult không lỗi", !t1.error, t1.error?.message ?? "");
  convIds.push(t1.data);
  let st = await convState(t1.data);
  check("T1 conv approval_pending=true", st?.approval_pending === true);
  let mem = await members(t1.data);
  check(
    "T1 member = chỉ kidA (admin)",
    mem.length === 1 &&
      mem[0].user_id === ids.kidA &&
      mem[0].role === "admin",
  );
  let rq = await reqs(t1.data);
  check(
    "T1 đúng 1 request (kidA→out1, pending)",
    rq.length === 1 &&
      rq[0].child_id === ids.kidA &&
      rq[0].contact_id === ids.out1 &&
      rq[0].status === "pending",
  );

  // ---------- T2a: outsider gọi vào cặp đang pending → guard ----------
  const t2a = await rpcDM("out1", ids.kidA);
  check(
    "T2a non-member vào conv pending → pending_approval",
    !!t2a.error && t2a.error.message.includes("pending_approval"),
  );

  // ---------- T2: out2 → kidA (adult → child — chiều ngược, bug a) ----------
  const t2 = await rpcDM("out2", ids.kidA);
  check(
    "T2 rpc adult→con không lỗi (đã hết not_allowed)",
    !t2.error,
    t2.error?.message ?? "",
  );
  convIds.push(t2.data);
  st = await convState(t2.data);
  check("T2 conv approval_pending=true", st?.approval_pending === true);
  mem = await members(t2.data);
  check(
    "T2 member đủ 2 (out2 admin + kidA member)",
    mem.length === 2 &&
      mem.some((m) => m.user_id === ids.out2 && m.role === "admin") &&
      mem.some((m) => m.user_id === ids.kidA && m.role === "member"),
  );
  rq = await reqs(t2.data);
  check(
    "T2 đúng 1 request (child_id=kidA, contact_id=out2) → push ba mẹ kidA",
    rq.length === 1 &&
      rq[0].child_id === ids.kidA &&
      rq[0].contact_id === ids.out2,
  );
  const t2re = await rpcDM("out2", ids.kidA);
  check(
    "T2 member re-call trả đúng conv, không lỗi",
    !t2re.error && t2re.data === t2.data,
  );
  const t2re2 = await rpcDM("kidA", ids.out2);
  check(
    "T2 request-owner re-call trả đúng conv",
    !t2re2.error && t2re2.data === t2.data,
  );
  rq = await reqs(t2.data);
  check("T2 re-call không tạo request dup", rq.length === 1);

  // ---------- T3: kidA → kidB (child ↔ child — bug b) ----------
  const t3 = await rpcDM("kidA", ids.kidB);
  check("T3 rpc con↔con không lỗi", !t3.error, t3.error?.message ?? "");
  convIds.push(t3.data);
  st = await convState(t3.data);
  check("T3 conv approval_pending=true", st?.approval_pending === true);
  mem = await members(t3.data);
  check("T3 member đủ 2", mem.length === 2);
  rq = await reqs(t3.data);
  const reqAtoB = rq.find((r) => r.child_id === ids.kidA);
  const reqBtoA = rq.find((r) => r.child_id === ids.kidB);
  check(
    "T3 2 requests hai chiều đều pending",
    rq.length === 2 &&
      !!reqAtoB &&
      reqAtoB.status === "pending" &&
      !!reqBtoA &&
      reqBtoA.status === "pending",
  );

  // ---------- T4: mô phỏng approve route — duyệt 1 chiều conv vẫn khoá ----------
  await admin
    .from("contact_requests")
    .update({
      status: "approved",
      decided_at: new Date().toISOString(),
      decided_by: ids.p1,
    })
    .eq("id", reqAtoB.id);
  await admin.from("conversation_members").upsert(
    [
      { conversation_id: t3.data, user_id: ids.kidA, role: "member" },
      { conversation_id: t3.data, user_id: ids.kidB, role: "member" },
    ],
    { onConflict: "conversation_id,user_id" },
  );
  const { count: pendCount } = await admin
    .from("contact_requests")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", t3.data)
    .eq("status", "pending");
  check("T4 sau khi parent A duyệt, còn 1 request pending (phía B)", pendCount === 1);
  st = await convState(t3.data);
  check("T4 conv vẫn approval_pending=true (route chưa clear)", st?.approval_pending === true);
  await admin
    .from("contact_requests")
    .update({
      status: "approved",
      decided_at: new Date().toISOString(),
      decided_by: ids.q1,
    })
    .eq("id", reqBtoA.id);
  const { count: pendCount2 } = await admin
    .from("contact_requests")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", t3.data)
    .eq("status", "pending");
  check("T4 cả 2 phía duyệt xong → count pending = 0", pendCount2 === 0);
  await admin.from("conversations").update({ approval_pending: false }).eq("id", t3.data);
  st = await convState(t3.data);
  check("T4 route clear → conv mở", st?.approval_pending === false);

  // ---------- T5: mirror-deny (mô phỏng reject route) ----------
  const t5 = await rpcDM("kidA", ids.kidB2);
  check("T5 rpc tạo cặp mới (kidA→kidB2) không lỗi", !t5.error);
  convIds.push(t5.data);
  rq = await reqs(t5.data);
  check("T5 2 requests hai chiều", rq.length === 2);
  const t5mine = rq.find((r) => r.child_id === ids.kidA);
  const decidedAt = new Date().toISOString();
  await admin
    .from("contact_requests")
    .update({ status: "denied", decided_at: decidedAt, decided_by: ids.p1 })
    .eq("id", t5mine.id);
  // mirror-deny — đúng chuỗi .update() của reject route
  await admin
    .from("contact_requests")
    .update({ status: "denied", decided_at: decidedAt, decided_by: ids.p1 })
    .eq("conversation_id", t5.data)
    .eq("status", "pending")
    .eq("child_id", ids.kidB2)
    .eq("contact_id", ids.kidA)
    .neq("id", t5mine.id);
  rq = await reqs(t5.data);
  check(
    "T5 mirror row cũng denied, cùng decided_by",
    rq.every((r) => r.status === "denied" && r.decided_by === ids.p1),
  );
  st = await convState(t5.data);
  check("T5 conv vẫn khoá (approval_pending=true)", st?.approval_pending === true);
  const t1reqs = await reqs(t1.data);
  check(
    "T5 request trên conv KHÁC không bị chạm",
    t1reqs.length === 1 && t1reqs[0].status === "pending",
  );

  // ---------- T6: request_group_member ----------
  const gconv = crypto.randomUUID();
  convIds.push(gconv);
  await admin.from("conversations").insert({
    id: gconv,
    type: "group",
    created_by: ids.kidA,
    name: "G" + ts,
  });
  await admin.from("conversation_members").insert([
    { conversation_id: gconv, user_id: ids.kidA, role: "admin" },
    { conversation_id: gconv, user_id: ids.out1, role: "member" },
    { conversation_id: gconv, user_id: ids.q1, role: "member" },
  ]);
  const g1 = await clients.kidA.rpc("request_group_member", {
    p_conv: gconv,
    p_user: ids.out2,
  });
  check("T6 child mời adult → không lỗi", !g1.error, g1.error?.message ?? "");
  rq = await reqs(gconv);
  check(
    "T6 row (kidA, out2, conv) pending",
    rq.length === 1 &&
      rq[0].child_id === ids.kidA &&
      rq[0].contact_id === ids.out2 &&
      rq[0].status === "pending",
  );
  const g2 = await clients.kidA.rpc("request_group_member", {
    p_conv: gconv,
    p_user: ids.out2,
  });
  check(
    "T6 dup pending → already_pending",
    !!g2.error && g2.error.message.includes("already_pending"),
  );
  const g3 = await clients.out2.rpc("request_group_member", {
    p_conv: gconv,
    p_user: ids.kidB,
  });
  check(
    "T6 caller không phải member → not_member",
    !!g3.error && g3.error.message.includes("not_member"),
  );
  const g4 = await clients.out1.rpc("request_group_member", {
    p_conv: gconv,
    p_user: ids.kidB,
  });
  check("T6 adult member mời child → không lỗi", !g4.error, g4.error?.message ?? "");
  rq = await reqs(gconv);
  check(
    "T6 row (kidB, out1, conv) — request hướng con được thêm",
    rq.some((r) => r.child_id === ids.kidB && r.contact_id === ids.out1),
  );
  const g5 = await clients.q1.rpc("request_group_member", {
    p_conv: gconv,
    p_user: ids.kidA,
  });
  check(
    "T6 p_user đã là member → already_member",
    !!g5.error && g5.error.message.includes("already_member"),
  );
  const g6 = await clients.kidA.rpc("request_group_member", {
    p_conv: gconv,
    p_user: ids.p1,
  });
  check(
    "T6 cùng family → not_needed",
    !!g6.error && g6.error.message.includes("not_needed"),
  );
  const g7 = await clients.kidA.rpc("request_group_member", {
    p_conv: gconv,
    p_user: ids.kidB,
  });
  check("T6 con↔con trong group → không lỗi", !g7.error, g7.error?.message ?? "");
  rq = await reqs(gconv);
  check(
    "T6 con↔con trong group → đủ 2 rows hai chiều",
    rq.some((r) => r.child_id === ids.kidA && r.contact_id === ids.kidB) &&
      rq.some((r) => r.child_id === ids.kidB && r.contact_id === ids.kidA),
  );

  // ---------- RLS: parent chỉ thấy request của con mình ----------
  const p1sees = await clients.p1
    .from("contact_requests")
    .select("id, child_id")
    .eq("conversation_id", t2.data);
  check(
    "RLS parent A thấy request của con mình (conv T2)",
    (p1sees.data?.length ?? 0) === 1 && p1sees.data[0].child_id === ids.kidA,
  );
  const q1seesT2 = await clients.q1
    .from("contact_requests")
    .select("id")
    .eq("conversation_id", t2.data);
  check(
    "RLS parent B không thấy request của family A",
    (q1seesT2.data?.length ?? 0) === 0,
  );
  const q1seesT5 = await clients.q1
    .from("contact_requests")
    .select("id, child_id")
    .eq("conversation_id", t5.data);
  check(
    "RLS parent B thấy request của con mình (kidB2, conv T5)",
    (q1seesT5.data?.length ?? 0) === 1 && q1seesT5.data[0].child_id === ids.kidB2,
  );
} finally {
  // ---------- cleanup: FK conversations.created_by → profiles RESTRICT ----------
  try {
    if (convIds.length) {
      await admin.from("contact_requests").delete().in("conversation_id", convIds);
      await admin.from("conversation_members").delete().in("conversation_id", convIds);
      await admin.from("conversations").delete().in("id", convIds);
    }
    if (famA || famB) {
      await admin
        .from("families")
        .delete()
        .in("id", [famA, famB].filter(Boolean));
    }
    for (const u of Object.values(ids)) {
      await admin.auth.admin.deleteUser(u).catch(() => {});
    }
  } catch (e) {
    console.error("cleanup error:", e?.message ?? e);
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} pass / ${failed.length} fail`);
if (failed.length) {
  console.log("FAILED:", failed.map((f) => f.name).join("; "));
}
process.exit(failed.length ? 1 : 0);
