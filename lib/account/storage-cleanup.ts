import type { SupabaseClient } from "@supabase/supabase-js";

export interface StorageCleanupJob {
  id: string;
  account_job_id: string | null;
  conv_id: string | null;
  message_id: string | null;
  bucket_id: string;
  prefix: string;
  status: "pending" | "running" | "failed" | "done";
  attempts: number;
  error: string | null;
}

export interface StorageCleanupResult {
  claimed: boolean;
  jobId?: string;
  status?: StorageCleanupJob["status"];
  removed?: number;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Claim và xoá TỐI ĐA 100 objects của một prefix. Không bao giờ đánh dấu done
 * sau remove(): done chỉ khi một list sau đó trả prefix rỗng. Mỗi invocation
 * kết thúc lease bằng done/retry/failed để request khác hoặc scheduler resume.
 */
export async function processNextStorageCleanupJob(
  admin: SupabaseClient,
  worker: string,
  accountJobId: string | null = null,
): Promise<StorageCleanupResult> {
  const { data: job, error: claimError } = await admin.rpc(
    "pc_claim_next_storage_cleanup",
    { p_worker: worker, p_account: accountJobId },
  );
  if (claimError) throw new Error(`storage_claim: ${claimError.message}`);
  const claimed = (job ?? null) as StorageCleanupJob | null;
  if (!claimed) return { claimed: false };

  try {
    const { data, error } = await admin.storage
      .from(claimed.bucket_id)
      .listV2({ prefix: claimed.prefix, limit: 100, with_delimiter: false });
    if (error) throw new Error(`storage_list: ${error.message}`);

    const objects = data?.objects ?? [];
    if (objects.length === 0 && !data?.hasNext) {
      const { data: done, error: doneError } = await admin.rpc(
        "pc_finish_storage_cleanup",
        { p_job: claimed.id, p_worker: worker, p_outcome: "done" },
      );
      if (doneError) throw new Error(`storage_done: ${doneError.message}`);
      return { claimed: true, jobId: claimed.id, status: done.status, removed: 0 };
    }

    const paths = objects.map((object) => {
      const path = object.key ??
        (object.name.startsWith(claimed.prefix)
          ? object.name
          : `${claimed.prefix}${object.name}`);
      // Không cho response lạ làm worker xoá ngoài prefix đã claim.
      if (!path.startsWith(claimed.prefix) || path.length <= claimed.prefix.length) {
        throw new Error("storage_list: object ngoài prefix");
      }
      return path;
    });
    if (paths.length) {
      const { error: removeError } = await admin.storage
        .from(claimed.bucket_id)
        .remove(paths);
      if (removeError) throw new Error(`storage_remove: ${removeError.message}`);
    }

    const { data: retry, error: retryError } = await admin.rpc(
      "pc_finish_storage_cleanup",
      { p_job: claimed.id, p_worker: worker, p_outcome: "retry" },
    );
    if (retryError) throw new Error(`storage_retry: ${retryError.message}`);
    return {
      claimed: true,
      jobId: claimed.id,
      status: retry.status,
      removed: paths.length,
    };
  } catch (cause) {
    const reason = messageOf(cause).slice(0, 900);
    const { error: failError } = await admin.rpc("pc_finish_storage_cleanup", {
      p_job: claimed.id,
      p_worker: worker,
      p_outcome: "failed",
      p_error: reason,
    });
    if (failError) throw new Error(`${reason}; storage_fail: ${failError.message}`);
    throw cause;
  }
}
