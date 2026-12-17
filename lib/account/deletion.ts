import type { SupabaseClient } from "@supabase/supabase-js";
import { processNextStorageCleanupJob } from "./storage-cleanup";

export type AccountDeletionStep =
  | "revoke_sessions"
  | "storage"
  | "database"
  | "storage_verify"
  | "delete_user"
  | "done";

export interface AccountDeletionJob {
  id: string;
  uid: string;
  status: "pending" | "deleting" | "failed" | "done";
  step: AccountDeletionStep;
  error: string | null;
  attempts: number;
  storage_plan_done: boolean;
  next_retry_at: string;
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/eyJ[A-Za-z0-9._-]{80,}/g, "[redacted]")
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, "[redacted]")
    .slice(0, 900);
}

function rpcError(label: string, error: { message: string }): Error {
  return new Error(`${label}: ${error.message}`);
}

export async function requestAccountDeletion(
  admin: SupabaseClient,
  uid: string,
  resumeTokenHash: string,
): Promise<AccountDeletionJob> {
  const { data, error } = await admin.rpc("pc_request_account_deletion", {
    p_uid: uid,
    p_resume_token_hash: resumeTokenHash,
  });
  if (error) throw rpcError("account_request", error);
  return data as AccountDeletionJob;
}

export async function claimAccountDeletion(
  admin: SupabaseClient,
  jobId: string,
  resumeTokenHash: string,
  worker: string,
): Promise<AccountDeletionJob> {
  const { data, error } = await admin.rpc("pc_claim_account_deletion", {
    p_job: jobId,
    p_resume_token_hash: resumeTokenHash,
    p_worker: worker,
  });
  if (error) throw rpcError("account_claim", error);
  return data as AccountDeletionJob;
}

async function claimNextAccountDeletion(
  admin: SupabaseClient,
  worker: string,
): Promise<AccountDeletionJob | null> {
  const { data, error } = await admin.rpc("pc_claim_next_account_deletion", {
    p_worker: worker,
  });
  if (error) throw rpcError("account_claim_next", error);
  return (data ?? null) as AccountDeletionJob | null;
}

async function advance(
  admin: SupabaseClient,
  job: AccountDeletionJob,
  worker: string,
): Promise<AccountDeletionJob> {
  const { data, error } = await admin.rpc("pc_advance_account_deletion", {
    p_job: job.id,
    p_worker: worker,
    p_expected: job.step,
  });
  if (error) throw rpcError("account_advance", error);
  return data as AccountDeletionJob;
}

async function defer(
  admin: SupabaseClient,
  job: AccountDeletionJob,
  worker: string,
  delaySeconds = 0,
): Promise<AccountDeletionJob> {
  const { data, error } = await admin.rpc("pc_defer_account_deletion", {
    p_job: job.id,
    p_worker: worker,
    p_delay_seconds: delaySeconds,
  });
  if (error) throw rpcError("account_defer", error);
  return data as AccountDeletionJob;
}

async function fail(
  admin: SupabaseClient,
  job: AccountDeletionJob,
  worker: string,
  cause: unknown,
): Promise<AccountDeletionJob> {
  const { data, error } = await admin.rpc("pc_fail_account_deletion", {
    p_job: job.id,
    p_worker: worker,
    p_error: `${job.step}: ${errorMessage(cause)}`,
    p_failed_step: job.step,
  });
  if (error) throw rpcError(`account_fail (${errorMessage(cause)})`, error);
  return data as AccountDeletionJob;
}

function missingAuthUser(error: { status?: number; code?: string; message: string }) {
  return error.status === 404 || error.code === "user_not_found" ||
    /user.*(?:not found|does not exist)/i.test(error.message);
}

/** Chạy đúng một step/batch của job đã claim. Không dùng waitUntil/background work. */
export async function runAccountDeletionStep(
  admin: SupabaseClient,
  claimed: AccountDeletionJob,
  worker: string,
  accessToken?: string,
): Promise<AccountDeletionJob> {
  if (claimed.status === "done" || claimed.step === "done") return claimed;
  let revokeCommitted = false;
  try {
    switch (claimed.step) {
      case "revoke_sessions": {
        if (!accessToken) throw new Error("reauth_required");
        const { error } = await admin.auth.admin.signOut(accessToken, "global");
        if (error) throw error;
        // Đã revoke thật: nếu transition lỗi, failed step phải là storage để
        // coordinator resume được mà không cần lại access JWT.
        revokeCommitted = true;
        return await advance(admin, claimed, worker);
      }
      case "storage": {
        if (!claimed.storage_plan_done) {
          const { data, error } = await admin.rpc("pc_plan_account_storage", {
            p_job: claimed.id,
            p_worker: worker,
            p_limit: 100,
          });
          if (error) throw rpcError("storage_plan", error);
          // Một plan batch tối đa 100 messages/invocation; 0 cũng là plan hoàn tất.
          void data;
          return await defer(admin, claimed, worker);
        }
        const result = await processNextStorageCleanupJob(admin, worker, claimed.id);
        if (result.claimed) return await defer(admin, claimed, worker);
        const { data: open, error: openError } = await admin.rpc(
          "pc_account_storage_open_count",
          { p_job: claimed.id, p_worker: worker },
        );
        if (openError) throw rpcError("storage_open_count", openError);
        return open === 0
          ? await advance(admin, claimed, worker)
          : await defer(admin, claimed, worker, 2); // lease của Storage worker khác
      }
      case "database": {
        const { data, error } = await admin.rpc("pc_account_delete_public_data", {
          p_job: claimed.id,
          p_worker: worker,
        });
        if (error) throw rpcError("database_cleanup", error);
        return data as AccountDeletionJob;
      }
      case "storage_verify": {
        // Cascade delete có thể enqueue thêm objects của messages khác trong solo conv.
        const result = await processNextStorageCleanupJob(admin, worker, claimed.id);
        if (result.claimed) return await defer(admin, claimed, worker);
        const { data: open, error: openError } = await admin.rpc(
          "pc_account_storage_open_count",
          { p_job: claimed.id, p_worker: worker },
        );
        if (openError) throw rpcError("storage_verify_open_count", openError);
        return open === 0
          ? await advance(admin, claimed, worker)
          : await defer(admin, claimed, worker, 2);
      }
      case "delete_user": {
        const { error } = await admin.auth.admin.deleteUser(claimed.uid);
        if (error && !missingAuthUser(error)) {
          // JWT cũ hoặc write đang bay có thể tạo FK/storage rows sau cleanup.
          // Quay lại database để reconcile thay vì kẹt retry delete_user mãi.
          return await fail(
            admin,
            { ...claimed, step: "database" },
            worker,
            error,
          );
        }
        return await advance(admin, claimed, worker);
      }
    }
  } catch (cause) {
    return await fail(
      admin,
      revokeCommitted ? { ...claimed, step: "storage" } : claimed,
      worker,
      cause,
    );
  }
}

/**
 * Entry point cho coordinator gọi định kỳ. Giới hạn cả account steps lẫn orphan
 * batches để mỗi serverless response ngắn; backlog được giữ durable cho lần sau.
 */
export async function runDeletionWorkerBatch(
  admin: SupabaseClient,
  worker: string,
  accountBudget = 4,
  orphanBudget = 4,
) {
  const accounts: AccountDeletionJob[] = [];
  for (let i = 0; i < accountBudget; i++) {
    const claimed = await claimNextAccountDeletion(admin, worker);
    if (!claimed) break;
    accounts.push(await runAccountDeletionStep(admin, claimed, worker));
  }

  const orphanResults = [];
  const errors: string[] = [];
  for (let i = 0; i < orphanBudget; i++) {
    try {
      const result = await processNextStorageCleanupJob(admin, worker);
      if (!result.claimed) break;
      orphanResults.push(result);
    } catch (error) {
      errors.push(errorMessage(error));
      break; // lỗi đã ghi vào storage_cleanup_jobs; scheduler retry sau backoff.
    }
  }
  return { accounts, orphanResults, errors };
}
