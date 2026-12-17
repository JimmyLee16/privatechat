import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient as createAnonClient } from "@/lib/supabase/client";
import { createClient as createServerClient } from "@/lib/supabase/server";
import { jsonError, requireSessionUser } from "@/lib/keys/config";
import { pushToParentsOf } from "@/lib/push/notify";
import {
  claimAccountDeletion,
  requestAccountDeletion,
  runAccountDeletionStep,
  runDeletionWorkerBatch,
  type AccountDeletionJob,
} from "@/lib/account/deletion";

export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" };

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function workerSecretMatches(actual: string | null, expected: string | undefined) {
  if (!actual || !expected) return false;
  return timingSafeEqual(
    createHash("sha256").update(actual).digest(),
    createHash("sha256").update(expected).digest(),
  );
}

function deletionResponse(
  job: AccountDeletionJob,
  resumeToken?: string,
  status = 202,
) {
  return NextResponse.json(
    {
      jobId: job.id,
      ...(resumeToken ? { resumeToken } : {}),
      status: job.status,
      step: job.step,
      attempts: job.attempts,
      // Không trả SQL/Auth internals cho browser; chi tiết nằm trong service-only job.
      error: job.status === "failed" ? "step_failed" : null,
    },
    { status: job.status === "done" ? 200 : status, headers: NO_STORE },
  );
}

function claimErrorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("invalid_resume_token")) {
    return NextResponse.json({ error: "invalid_resume_token" }, { status: 403, headers: NO_STORE });
  }
  if (message.includes("job_locked") || message.includes("job_lease_lost")) {
    return NextResponse.json({ error: "job_locked" }, { status: 409, headers: NO_STORE });
  }
  if (message.includes("retry_not_due")) {
    return NextResponse.json({ error: "retry_not_due" }, { status: 425, headers: NO_STORE });
  }
  console.error("[account/delete] resume", message);
  return jsonError("internal", 500);
}

/**
 * POST /api/account/delete
 *  1) { password }: re-auth, tạo job + resume token, thu hồi sessions global.
 *  2) { jobId, resumeToken }: chạy đúng một step/batch rồi trả 202 để client resume.
 *  3) Header x-deletion-worker-key: coordinator chạy một bounded batch cho mọi jobs.
 *
 * Không có Promise/background task nào được giả định sống sau response. Scheduler
 * (external/Vercel cron hoặc pg_cron+pg_net) phải gọi endpoint (3), ví dụ mỗi phút.
 */
export async function POST(request: NextRequest) {
  const admin = createAdminClient();
  const worker = `route:${randomUUID()}`;

  if (request.headers.has("x-deletion-worker-key")) {
    if (!workerSecretMatches(
      request.headers.get("x-deletion-worker-key"),
      process.env.ACCOUNT_DELETION_WORKER_SECRET,
    )) {
      return jsonError("unauthorized", 401);
    }
    try {
      const result = await runDeletionWorkerBatch(admin, worker);
      return NextResponse.json(
        {
          ok: result.errors.length === 0,
          accounts: result.accounts.map((job) => ({
            id: job.id,
            uid: job.uid,
            status: job.status,
            step: job.step,
            attempts: job.attempts,
            error: job.error,
          })),
          orphanResults: result.orphanResults,
          errors: result.errors,
        },
        { status: 200, headers: NO_STORE },
      );
    } catch (error) {
      console.error("[account/delete] worker", error);
      return jsonError("internal", 500);
    }
  }

  let body: { password?: unknown; jobId?: unknown; resumeToken?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid json", 400);
  }

  if (body.jobId !== undefined || body.resumeToken !== undefined) {
    if (typeof body.jobId !== "string" || typeof body.resumeToken !== "string") {
      return jsonError("invalid resume", 422);
    }
    try {
      const claimed = await claimAccountDeletion(
        admin,
        body.jobId,
        hashToken(body.resumeToken),
        worker,
      );
      let accessToken: string | undefined;
      if (claimed.step === "revoke_sessions") {
        const server = await createServerClient();
        const { data } = await server.auth.getSession();
        accessToken = data.session?.access_token;
      }
      const job = await runAccountDeletionStep(admin, claimed, worker, accessToken);
      return deletionResponse(job);
    } catch (error) {
      return claimErrorResponse(error);
    }
  }

  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);
    if (typeof body.password !== "string" || !body.password) {
      return jsonError("thiếu mật khẩu", 422);
    }

    const { data: userData, error: userError } = await admin.auth.admin.getUserById(session.id);
    if (userError || !userData.user?.email) {
      console.error("[account/delete] no email", userError);
      return jsonError("không xác định được tài khoản", 500);
    }
    const { error: signInError } = await createAnonClient().auth.signInWithPassword({
      email: userData.user.email,
      password: body.password,
    });
    if (signInError) return jsonError("Mật khẩu không đúng", 403);

    const server = await createServerClient();
    const { data: current } = await server.auth.getSession();
    if (!current.session?.access_token) return jsonError("unauthorized", 401);

    const resumeToken = randomBytes(32).toString("base64url");
    let job = await requestAccountDeletion(admin, session.id, hashToken(resumeToken));

    // Push trước khi family_members bị xoá; ping-only và best-effort như hành vi cũ.
    try {
      const { data: childRows } = await admin
        .from("family_members").select("family_id")
        .eq("user_id", session.id).eq("role", "child");
      if (childRows?.length) await pushToParentsOf(admin, session.id, { type: "security" });
    } catch (error) {
      console.warn("[account/delete] push parents failed", error);
    }

    try {
      const claimed = await claimAccountDeletion(admin, job.id, hashToken(resumeToken), worker);
      job = await runAccountDeletionStep(admin, claimed, worker, current.session.access_token);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("job_locked") && !message.includes("retry_not_due")) throw error;
      // Job cũ đang backoff/lease: vẫn trả token MỚI để browser không bị kẹt sau rotate.
    }
    return deletionResponse(job, resumeToken);
  } catch (error) {
    console.error("[account/delete] create", error);
    return jsonError("internal", 500);
  }
}
