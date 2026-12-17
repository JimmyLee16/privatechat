import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import { pushToParentsOf, pushToUsers } from "@/lib/push/notify";
import {
  assertChildRecoveryRequest,
  consumeRecoveryStep,
  getFamilyTotpSecret,
  totpStep,
  totpVerify,
} from "@/lib/keys/totp";

export const runtime = "nodejs";

interface Body {
  /** Mã TOTP trên màn Gia đình của ba mẹ — CHỈ requester role=child. */
  recovery_code?: string;
  /** Mật khẩu tài khoản — re-auth parent/unlinked → duyệt ngay. */
  password?: string;
}

/** Sai mã tối đa trong 1 TOTP window trước khi khoá tới step sau. */
const MAX_CODE_FAILS = 10;

/**
 * POST /api/keys/reset-request — yêu cầu đặt lại khoá.
 *  - recovery_code chỉ được nhận cho requester child; step đúng được consume
 *    atomic nên không thể tái dùng trong tolerance window.
 *  - Parent/unlinked tự reset phải password re-auth, hoặc pending để co-parent
 *    duyệt qua RPC approve_key_reset (self-approve đã bị chặn).
 *  - Không credentials phù hợp → pending, cooldown mặc định +24h.
 * Idempotent: active request hoặc completed đang chờ revoke được trả lại,
 * không tạo grant mới và không spam push.
 */
export async function POST(req: Request) {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    let body: Body = {};
    try {
      body = (await req.json()) as Body;
    } catch {
      // body rỗng OK — pending request mặc định.
    }
    const recoveryCode =
      typeof body.recovery_code === "string" ? body.recovery_code.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";

    const admin = createAdminClient();
    const db = admin as SupabaseClient;

    // Đọc role TRƯỚC idempotent return: parent gửi recovery_code luôn bị
    // reject, kể cả khi đã có pending request (SEC-05).
    const { data: memberships, error: membershipError } = await admin
      .from("family_members")
      .select("family_id, role")
      .eq("user_id", session.id);
    if (membershipError) throw membershipError;
    const memberRows = (memberships ?? []) as {
      family_id: string;
      role: "dad" | "mom" | "child" | "family_member";
    }[];
    const childFamilyIds = memberRows
      .filter((m) => m.role === "child")
      .map((m) => m.family_id);
    const isChild = childFamilyIds.length > 0;
    if (recoveryCode && !isChild) {
      return jsonError("invalid_recovery_code", 403);
    }

    // Đã có request active → idempotent trả lại.
    const { data: existing, error: existingError } = await admin
      .from("key_reset_requests")
      .select("id, status, ready_at")
      .eq("user_id", session.id)
      .in("status", ["pending", "approved"])
      .order("requested_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existing) return jsonNoStore({ request: existing });

    // DB wipe đã xong nhưng revoke Auth chưa xong cũng chặn grant mới. Client
    // dùng cờ này để quay lại reset-execute thay vì tạo identity mới sớm.
    const { data: revocationPending, error: revocationLookupError } = await db
      .from("key_reset_requests")
      .select("id, status, ready_at")
      .eq("user_id", session.id)
      .eq("status", "completed")
      .eq("revocation_pending", true)
      .order("requested_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (revocationLookupError) throw revocationLookupError;
    if (revocationPending) {
      return jsonNoStore({
        request: { ...revocationPending, revocation_pending: true },
      });
    }

    let approved = false;
    if (recoveryCode) {
      const step = totpStep();
      const { data: codeRows, error: codeLookupError } = await admin
        .from("family_recovery_codes")
        .select("family_id")
        .in("family_id", childFamilyIds);
      if (codeLookupError) throw codeLookupError;

      for (const r of (codeRows ?? []) as { family_id: string }[]) {
        // Fail-counter atomic; vượt cap thì khoá tới step tiếp theo.
        const { data: bumped, error: bumpError } = await admin.rpc(
          "bump_recovery_fail",
          { p_family: r.family_id, p_step: step },
        );
        if (bumpError) throw bumpError;
        if (typeof bumped !== "number" || bumped > MAX_CODE_FAILS) continue;

        const secret = await getFamilyTotpSecret(admin, r.family_id);
        if (!secret) continue;
        const matchedStep = totpVerify(secret, recoveryCode);
        if (matchedStep === null) continue;

        // Không chỉ so code: requester phải là child của family và step chỉ
        // được tiêu thụ một lần. Consume false = reuse/step cũ → fail closed.
        await assertChildRecoveryRequest(admin, r.family_id, session.id);
        const consumed = await consumeRecoveryStep(
          admin,
          r.family_id,
          matchedStep,
        );
        if (!consumed) return jsonError("invalid_recovery_code", 403);
        approved = true;
        break;
      }
      if (!approved) return jsonError("invalid_recovery_code", 403);
    }

    // Re-auth bằng mật khẩu tài khoản (parent/unlinked), không persist session
    // và không log password. Child không có đường self-approve này.
    if (!approved && password && !isChild) {
      const { data: authUser } = await admin.auth.admin.getUserById(session.id);
      const email = authUser?.user?.email;
      if (!email) return jsonError("internal", 500);
      const anon = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } },
      );
      const { error: pwErr } = await anon.auth.signInWithPassword({
        email,
        password,
      });
      if (pwErr) return jsonError("wrong_password", 403);
      approved = true;
    }

    const { data: created, error } = await admin
      .from("key_reset_requests")
      .insert(
        approved
          ? {
              user_id: session.id,
              status: "approved",
              resolved_at: new Date().toISOString(),
            }
          : { user_id: session.id },
      )
      .select("id, status, ready_at")
      .single();
    if (error) {
      // Race với request khác — partial unique chặn → trả row hiện có.
      const { data: again } = await admin
        .from("key_reset_requests")
        .select("id, status, ready_at")
        .eq("user_id", session.id)
        .in("status", ["pending", "approved"])
        .order("requested_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (again) return jsonNoStore({ request: again });
      throw error;
    }

    // Ping-only {type:'security'}, không content/private key.
    void (isChild
      ? pushToParentsOf(admin, session.id, { type: "security" })
      : pushToUsers(admin, [session.id], { type: "security" }));

    return jsonNoStore({ request: created });
  } catch (e) {
    console.error("[keys/reset-request]", e);
    return jsonError("internal", 500);
  }
}
