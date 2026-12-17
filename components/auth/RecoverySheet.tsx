"use client";

// RecoverySheet — luồng "không mở được khoá" (mất/quên identity key E2EE).
// Mở từ UnlockScreen (link "Tôi không mở được khoá"), z-70 qua <Sheet>.
//
// Nguyên tắc: server KHÔNG giữ private key → đặt lại = tạo keypair mới.
// Tin nhắn cũ mất vĩnh viễn — cảnh báo luôn hiển thị trước mọi quyết định.
//
// API (app/api/keys/*):
//   POST   reset-request  {} | {recovery_code} | {password} → {request:{...}}
//          - mã khôi phục TOTP đúng (trên màn Gia đình của ba mẹ, đổi mỗi
//            90s) → status 'approved' ngay. Không code → 'pending',
//            ready_at = +24h. Parent/unlinked gửi {password} → re-auth đúng
//            → 'approved' ngay (child không dùng được đường này).
//            Idempotent: request pending/approved còn tồn tại → trả lại row
//            đó (200). 403 invalid_recovery_code | wrong_password.
//   GET    reset-status → {request: {status,requested_at,ready_at,...}|null}
//   DELETE reset-status → huỷ request pending/approved của mình.
//   POST   reset-execute (no body) → 200 chỉ sau wipe+revoke other sessions;
//          404 no_request; 403 cooldown/parent_approval_required;
//          503 revocation_failed (DB xong, retry revoke, KHÔNG keygen sớm).
//
// Flow theo role (useFamilyMembership):
//   child   → "Nhờ ba mẹ duyệt" → chờ + poll 15s → approved → "Tạo khoá mới".
//             Fallback: nhập mã gia đình 6 số (code đúng → approved ngay).
//   parent  → nhập mật khẩu → approved + tạo khoá ngay. Quên mật khẩu →
//             request → countdown ready_at (24h) hoặc co-parent duyệt.
//   unlinked→ giống parent nhưng không có co-parent. Recovery code chỉ dành
//             cho child; parent/unlinked không tự duyệt bằng TOTP (SEC-05).
//
// Execute ok → xoá blob khoá CŨ trong IndexedDB (kẻo unwrap nhầm identity đã
// mất) → check session (server revoke 'others' — session mình giữ; nếu chết
// → /login là trạng thái hợp lệ) → generateIdentityKeyPair → publish pubkey
// lên profiles (RLS self) → unlockStore.unlock → onClose → UnlockScreen tự
// chạy tiếp flow enroll.

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useUnlockStore } from "@/lib/stores/unlock";
import { useFamilyMembership } from "@/lib/hooks/use-family";
import { isParentRole } from "@/lib/stores/family";
import {
  generateIdentityKeyPair,
  exportPublicKeyJwk,
} from "@/lib/crypto/identity";
import { deleteWrappedKey } from "@/lib/crypto/keystore";
import { showToast } from "@/lib/push/toast";
import { Sheet } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { FamilyCodeInput } from "./FamilyCodeInput";

interface ResetStatus {
  status: "none" | "pending" | "approved" | "denied";
  ready_at?: string | null;
}

const POLL_MS = 15_000;
const TICK_MS = 5_000;

function fmtReadyAt(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const date = d.toLocaleDateString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  return `${time} ngày ${date}`;
}

export function RecoverySheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { status: memberStatus, role } = useFamilyMembership();

  const [reset, setReset] = useState<ResetStatus | null>(null); // null = đang tải
  const [codeMode, setCodeMode] = useState(false);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [coParents, setCoParents] = useState<string[]>([]);
  const [now, setNow] = useState(0);
  const [revocationPending, setRevocationPending] = useState(false);

  // Render-phase reset mỗi lần sheet mở (pattern PassphraseSheet — không effect).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setReset(null);
      setCodeMode(false);
      setPw("");
      setBusy(false);
      setErr(null);
      setCoParents([]);
      setRevocationPending(false);
    }
  }

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/keys/reset-status");
      const data = (await res.json().catch(() => null)) as {
        request?: {
          status?: string;
          ready_at?: string | null;
          revocation_pending?: boolean;
        } | null;
      } | null;
      if (res.ok) {
        const r = data?.request ?? null;
        const s = r?.status;
        if (r?.revocation_pending) {
          // DB đã wipe nhưng Auth chưa revoke xong — chỉ được retry bước này.
          setRevocationPending(true);
          setReset({ status: "approved", ready_at: r.ready_at ?? null });
        } else {
          setRevocationPending(false);
          // completed/cancelled/expired → coi như không có request active.
          setReset(
            s === "pending" || s === "approved" || s === "denied"
              ? { status: s, ready_at: r?.ready_at ?? null }
              : { status: "none" },
          );
        }
      } else {
        // Route lỗi/mạng hỏng → giữ status cũ, lần đầu rơi về intro.
        setReset((prev) => prev ?? { status: "none" });
      }
    } catch {
      setReset((prev) => prev ?? { status: "none" });
    }
    setNow(Date.now());
  }, []);

  // Load status + uid khi mở (defer qua setTimeout — set-state-in-effect
  // cấm gọi hàm chứa setState đồng bộ trong effect body).
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void fetchStatus(), 0);
    void (async () => {
      const {
        data: { user },
      } = await createClient().auth.getUser();
      setUid(user?.id ?? null);
    })();
    return () => clearTimeout(t);
  }, [open, fetchStatus]);

  const isPending = reset?.status === "pending";

  // Poll status 15s khi đang chờ duyệt/cooldown + tick countdown 5s.
  useEffect(() => {
    if (!open || !isPending) return;
    const poll = setInterval(() => void fetchStatus(), POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [open, isPending, fetchStatus]);

  // Parent (dad/mom): tên co-parent cùng family để gợi ý "nhờ duyệt"
  // (RLS family_members).
  useEffect(() => {
    if (!open || !isParentRole(role) || !uid) return;
    void (async () => {
      type Row = {
        user_id: string;
        profile:
          | { display_name: string | null; username: string }
          | { display_name: string | null; username: string }[]
          | null;
      };
      const { data } = await createClient()
        .from("family_members")
        .select("user_id, profile:profiles(display_name, username)")
        .in("role", ["dad", "mom"])
        .neq("user_id", uid);
      const names = ((data ?? []) as unknown as Row[])
        .map((m) => {
          const p = Array.isArray(m.profile) ? m.profile[0] : m.profile;
          return p?.display_name ?? p?.username ?? null;
        })
        .filter((n): n is string => !!n);
      setCoParents(names);
    })();
  }, [open, role, uid]);

  /** Tạo yêu cầu đặt lại → pending (chờ ba mẹ / cooldown 24h). */
  async function requestReset() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/keys/reset-request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const data = (await res.json().catch(() => ({}))) as {
        request?: {
          status?: string;
          ready_at?: string | null;
          revocation_pending?: boolean;
        };
        error?: string;
      };
      if (!res.ok) {
        setErr("Chưa gửi được — thử lại sau một chút");
        return;
      }
      // Idempotent: approved hoặc completed-chờ-revoke → quay lại đúng bước.
      const s = data.request?.status;
      const needsRevoke = data.request?.revocation_pending === true;
      setRevocationPending(needsRevoke);
      setReset({
        status: s === "approved" || needsRevoke ? "approved" : "pending",
        ready_at: data.request?.ready_at ?? null,
      });
      setNow(Date.now());
      if (role === "child") {
        showToast("Đã gửi — nhắc ba mẹ mở app Gia đình nhé 💛");
      }
    } catch {
      setErr("Không kết nối được — kiểm tra mạng rồi thử lại");
    } finally {
      setBusy(false);
    }
  }

  /**
   * Đặt lại khoá (reset-execute, no body — server tự gate request). Chỉ gọi
   * khi approved / qua ready_at. `inner=true` khi gọi từ submitCode (busy đã
   * bật sẵn).
   */
  async function executeReset(inner = false) {
    if (!inner && busy) return;
    if (!inner) {
      setBusy(true);
      setErr(null);
    }
    try {
      const res = await fetch("/api/keys/reset-execute", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        ready_at?: string;
        reset_completed?: boolean;
      };
      if (!res.ok) {
        if (data.error === "revocation_failed" && data.reset_completed) {
          // Không tạo identity mới: RPC đã completed, chỉ còn revoke Auth.
          setRevocationPending(true);
          setReset({ status: "approved", ready_at: data.ready_at ?? null });
          setCodeMode(false);
          setErr(
            "Đã xoá khoá cũ nhưng CHƯA thu hồi được các phiên khác. Chưa hoàn tất — bấm “Thử thu hồi phiên lại”.",
          );
        } else if (
          res.status === 403 &&
          (data.error === "cooldown" ||
            data.error === "parent_approval_required")
        ) {
          setRevocationPending(false);
          setReset({ status: "pending", ready_at: data.ready_at ?? null });
          setCodeMode(false);
          if (data.error === "parent_approval_required") {
            setErr("Con cần ba mẹ duyệt trước khi tạo khoá mới");
          }
        } else if (res.status === 404 && data.error === "no_request") {
          setRevocationPending(false);
          setErr("Chưa có yêu cầu đặt lại — gửi yêu cầu trước nhé");
          setReset({ status: "none" });
        } else {
          setErr("Chưa đặt lại được — thử lại sau một chút");
        }
        return;
      }

      setRevocationPending(false);
      // Server đã wipe credentials + backup + revoke các phiên khác → blob cũ
      // giờ vô dụng — xoá ngay kẻo lần sau unwrap nhầm identity đã mất.
      if (uid) await deleteWrappedKey(uid).catch(() => {});

      // Server revoke sessions KHÁC (scope 'others') — session mình giữ.
      // Nếu vẫn chết → /login là trạng thái hợp lệ, không phải lỗi.
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const sessionUid = session?.user.id ?? uid;
      if (!session?.user || !sessionUid) {
        onClose();
        router.push("/login");
        showToast("Đăng nhập lại để hoàn tất");
        return;
      }

      const pair = await generateIdentityKeyPair();
      const jwk = await exportPublicKeyJwk(pair.publicKey);
      const { error: pubErr } = await supabase
        .from("profiles")
        .update({ identity_public_key: jwk })
        .eq("id", sessionUid);
      if (pubErr) {
        // Access token vừa chết giữa chừng → session coi như mất.
        onClose();
        router.push("/login");
        showToast("Đăng nhập lại để hoàn tất");
        return;
      }

      useUnlockStore.getState().unlock(pair, sessionUid);
      onClose();
      showToast("Đã tạo khoá mới — đăng ký sinh trắc học lại nhé");
    } catch {
      setErr("Không kết nối được — kiểm tra mạng rồi thử lại");
    } finally {
      setBusy(false);
    }
  }

  /**
   * Đường mã khôi phục TOTP: code đúng → request 'approved' ngay → execute
   * luôn. Request pending đang tồn tại sẽ nuốt request mới (route idempotent)
   * → phải huỷ trước khi gửi code.
   */
  async function submitCode(code: string) {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      if (reset?.status === "pending") {
        await fetch("/api/keys/reset-status", { method: "DELETE" }).catch(
          () => {},
        );
      }
      const res = await fetch("/api/keys/reset-request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ recovery_code: code }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        request?: {
          status?: string;
          ready_at?: string | null;
          revocation_pending?: boolean;
        };
        error?: string;
      };
      if (!res.ok) {
        if (data.error === "invalid_recovery_code") {
          setErr(
            "Mã chưa đúng hoặc đã đổi — nhờ ba mẹ đọc lại mã đang hiện nhé",
          );
          void fetchStatus(); // resync (có thể vừa huỷ pending)
        } else {
          setErr("Chưa gửi được — thử lại sau một chút");
        }
        return;
      }
      if (
        data.request?.status === "approved" ||
        data.request?.revocation_pending
      ) {
        setRevocationPending(data.request?.revocation_pending === true);
        await executeReset(true); // code hợp lệ → duyệt ngay → đặt lại luôn
        return;
      }
      // Code không validate được (vd. chưa link family) → request pending.
      setReset({
        status: "pending",
        ready_at: data.request?.ready_at ?? null,
      });
      setCodeMode(false);
    } catch {
      setErr("Không kết nối được — kiểm tra mạng rồi thử lại");
    } finally {
      setBusy(false);
    }
  }

  /**
   * Đường re-auth mật khẩu (parent/unlinked): chứng minh chính chủ bằng thứ
   * attacker-trộm-session không có → server approve ngay → execute luôn.
   * Request pending đang tồn tại nuốt request mới (idempotent) → huỷ trước.
   */
  async function submitPassword() {
    if (busy || !pw) return;
    setBusy(true);
    setErr(null);
    try {
      if (reset?.status === "pending") {
        await fetch("/api/keys/reset-status", { method: "DELETE" }).catch(
          () => {},
        );
      }
      const res = await fetch("/api/keys/reset-request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: pw }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        request?: {
          status?: string;
          ready_at?: string | null;
          revocation_pending?: boolean;
        };
        error?: string;
      };
      if (!res.ok) {
        setErr(
          data.error === "wrong_password"
            ? "Mật khẩu chưa đúng — thử lại"
            : "Chưa gửi được — thử lại sau một chút",
        );
        void fetchStatus(); // resync (có thể vừa huỷ pending)
        return;
      }
      if (
        data.request?.status === "approved" ||
        data.request?.revocation_pending
      ) {
        setRevocationPending(data.request?.revocation_pending === true);
        setPw("");
        await executeReset(true); // mật khẩu đúng → duyệt ngay → đặt lại luôn
        return;
      }
      setReset({
        status: "pending",
        ready_at: data.request?.ready_at ?? null,
      });
    } catch {
      setErr("Không kết nối được — kiểm tra mạng rồi thử lại");
    } finally {
      setBusy(false);
    }
  }

  // ---- derived ----
  const loading = memberStatus === "loading" || reset === null;
  const readyAtMs =
    reset && reset.status !== "none" && reset.ready_at
      ? new Date(reset.ready_at).getTime()
      : null;
  const pastReady = readyAtMs !== null && now > 0 && readyAtMs <= now;
  const canRun =
    reset?.status === "approved" ||
    (isPending && pastReady && role !== "child");

  return (
    <Sheet open={open} onClose={onClose} title="Tôi không mở được khoá">
      <div className="space-y-4 px-1 pb-2">
        {/* Cảnh báo trung thực — luôn hiển thị trước quyết định */}
        <div className="flex gap-3 rounded-3xl border border-amber-500/25 bg-amber-500/10 p-4">
          <Icon
            name="alert"
            size={20}
            className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300"
          />
          <p className="text-[13px] font-medium leading-relaxed text-foreground/75">
            Tin nhắn cũ sẽ{" "}
            <strong className="font-bold text-foreground">
              không đọc lại được
            </strong>{" "}
            — máy chủ không giữ khoá của bạn (đó là lý do tin nhắn luôn riêng
            tư). Bạn sẽ chat lại bình thường sau khi tạo khoá mới.
          </p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-foreground/50">
            <Icon name="hourglass" size={20} className="animate-pulse" />
            <span className="text-sm font-semibold">Đang kiểm tra…</span>
          </div>
        ) : codeMode ? (
          /* ---- Đường mã gia đình 6 số ---- */
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => {
                setErr(null);
                setCodeMode(false);
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 text-[13px] font-bold text-foreground/60 transition-colors hover:text-foreground"
            >
              <Icon name="back" size={16} />
              Quay lại
            </button>
            <p className="text-center text-[13px] font-medium leading-relaxed text-foreground/60">
              Nhờ ba mẹ mở app → mục{" "}
              <strong className="text-foreground">Gia đình → Mã khôi phục</strong>{" "}
              rồi đọc <strong className="text-foreground">mã 6 số</strong> cho bạn
              — mã đổi mỗi 90 giây nên nhập ngay nhé.
            </p>
            <FamilyCodeInput
              onComplete={(code) => void submitCode(code)}
              error={err ?? undefined}
            />
            {busy && (
              <p className="text-center text-xs font-semibold text-foreground/50">
                Đang kiểm tra…
              </p>
            )}
          </div>
        ) : (
          <>
            {/* ---- Được phép đặt lại ---- */}
            {canRun && (
              <div
                className={`space-y-3 rounded-3xl border p-4 text-center ${
                  revocationPending
                    ? "border-amber-500/30 bg-amber-500/10"
                    : "border-emerald-500/25 bg-emerald-500/10"
                }`}
              >
                <div
                  className={`flex items-center justify-center gap-2 ${
                    revocationPending
                      ? "text-amber-600 dark:text-amber-300"
                      : "text-emerald-600 dark:text-emerald-300"
                  }`}
                >
                  <Icon name={revocationPending ? "alert" : "shield-check"} size={22} />
                  <p className="text-sm font-extrabold">
                    {revocationPending
                      ? "Chưa thu hồi được các phiên khác"
                      : reset?.status === "approved"
                        ? role === "child"
                          ? "Ba mẹ đã cho phép rồi!"
                          : "Đã được duyệt"
                        : "Đã có thể đặt lại"}
                  </p>
                </div>
                <p className="text-[13px] font-medium text-foreground/60">
                  {revocationPending
                    ? "Khoá cũ đã xoá nhưng chưa an toàn xong. Thử lại bước thu hồi phiên trước khi tạo khoá mới."
                    : "Bấm nút dưới để tạo khoá mới — tin nhắn cũ sẽ mất."}
                </p>
                <Button
                  full
                  size="lg"
                  loading={busy}
                  icon={<Icon name="key" size={18} />}
                  onClick={() => void executeReset()}
                >
                  {revocationPending ? "Thử thu hồi phiên lại" : "Tạo khoá mới"}
                </Button>
              </div>
            )}

            {/* ---- Child: đang chờ ba mẹ ---- */}
            {isPending && !canRun && role === "child" && (
              <div className="flex flex-col items-center gap-3 py-2 text-center">
                <span aria-hidden className="animate-bounce text-5xl">
                  ⏳
                </span>
                <p className="text-base font-extrabold text-foreground">
                  Đang chờ ba mẹ bấm cho phép…
                </p>
                <p className="max-w-xs text-[13px] font-medium leading-relaxed text-foreground/60">
                  Ba mẹ mở app → mục{" "}
                  <strong className="text-foreground">Gia đình</strong> → bấm{" "}
                  <strong className="text-foreground">Duyệt</strong> là con vào
                  lại được. Trang này tự cập nhật.
                </p>
                <Button
                  variant="surface"
                  full
                  icon={<Icon name="bell" size={18} />}
                  onClick={() =>
                    showToast("Đã nhắc ba mẹ rồi — con đợi xíu nha 💛")
                  }
                >
                  Ba mẹ ơi, mở app Gia đình lên nha
                </Button>
                <CodeLink
                  onClick={() => {
                    setErr(null);
                    setCodeMode(true);
                  }}
                />
              </div>
            )}

            {/* ---- Parent / unlinked: countdown cooldown + password fast-path ---- */}
            {isPending && !canRun && role !== "child" && (
              <div className="space-y-3">
                <div className="space-y-2.5 rounded-3xl border border-line bg-surface-2/60 p-4 text-center">
                  <Icon
                    name="hourglass"
                    size={26}
                    className="mx-auto animate-pulse text-accent"
                  />
                  <p className="text-sm font-extrabold text-foreground">
                    Yêu cầu đã gửi — đang chờ
                  </p>
                  {readyAtMs !== null && reset?.ready_at && (
                    <p className="text-[13px] font-medium text-foreground/60">
                      Có thể đặt lại lúc{" "}
                      <strong className="text-foreground">
                        {fmtReadyAt(reset.ready_at)}
                      </strong>
                    </p>
                  )}
                  {isParentRole(role) && coParents.length > 0 && (
                    <p className="text-[13px] font-medium text-foreground/60">
                      Muốn nhanh hơn? Nhờ{" "}
                      <strong className="text-foreground">
                        {coParents.join(" hoặc ")}
                      </strong>{" "}
                      mở mục Gia đình bấm duyệt giúp.
                    </p>
                  )}
                </div>
                <PwGate
                  pw={pw}
                  setPw={setPw}
                  busy={busy}
                  onSubmit={() => void submitPassword()}
                />
              </div>
            )}

            {/* ---- Intro: chưa có request (hoặc vừa bị từ chối) ---- */}
            {(reset?.status === "none" || reset?.status === "denied") && (
              <div className="space-y-3">
                {reset?.status === "denied" && (
                  <p className="rounded-2xl border border-line bg-surface-2 px-4 py-2.5 text-center text-[13px] font-semibold text-foreground/60">
                    {role === "child"
                      ? "Ba mẹ chưa cho phép lần này — con có thể gửi lại yêu cầu."
                      : "Yêu cầu trước đã bị từ chối — bạn có thể gửi lại."}
                  </p>
                )}
                {role === "child" ? (
                  <>
                    <Button
                      full
                      size="lg"
                      loading={busy}
                      icon={<Icon name="heart" size={18} />}
                      onClick={() => void requestReset()}
                    >
                      Nhờ ba mẹ duyệt
                    </Button>
                    <CodeLink
                      onClick={() => {
                        setErr(null);
                        setCodeMode(true);
                      }}
                    />
                  </>
                ) : (
                  <>
                    {/* Re-auth mật khẩu → đặt lại ngay, không chờ 24h.
                        Chứng minh chính chủ mạnh hơn session token. */}
                    <PwGate
                      pw={pw}
                      setPw={setPw}
                      busy={busy}
                      onSubmit={() => void submitPassword()}
                    />
                    <button
                      type="button"
                      onClick={() => void requestReset()}
                      className="w-full rounded-full px-4 py-2 text-center text-[13px] font-semibold text-foreground/50 transition-colors hover:bg-surface-2 hover:text-foreground/70 min-h-[44px]"
                    >
                      Quên mật khẩu — gửi yêu cầu (chờ 24h
                      {isParentRole(role)
                        ? coParents.length > 0
                          ? ` hoặc nhờ ${coParents.join(" hoặc ")} duyệt`
                          : " hoặc nhờ ba/mẹ còn lại duyệt"
                        : ""}
                      )
                    </button>
                  </>
                )}
              </div>
            )}

            {err && (
              <p className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-center text-[13px] font-semibold text-red-400">
                {err}
              </p>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

/** Re-auth mật khẩu tài khoản (parent/unlinked) → approve + đặt lại ngay. */
function PwGate({
  pw,
  setPw,
  busy,
  onSubmit,
}: {
  pw: string;
  setPw: (v: string) => void;
  busy: boolean;
  onSubmit: () => void;
}) {
  return (
    <div className="space-y-2.5 rounded-3xl border border-accent/25 bg-surface-2/40 p-4">
      <p className="text-[13px] font-bold text-foreground/80">
        Nhập mật khẩu tài khoản để đặt lại ngay
      </p>
      <Input
        id="recovery-pw"
        icon="lock"
        type="password"
        placeholder="Mật khẩu tài khoản"
        autoComplete="current-password"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && pw && !busy) onSubmit();
        }}
      />
      <Button
        full
        size="lg"
        loading={busy}
        disabled={!pw}
        icon={<Icon name="key" size={18} />}
        onClick={onSubmit}
      >
        Đặt lại ngay
      </Button>
    </div>
  );
}

/** Link phụ "Con có mã gia đình 6 số" → chuyển sang nhập mã. */
function CodeLink({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full rounded-full px-4 py-2.5 text-center text-[13px] font-bold text-accent transition-colors hover:bg-surface-2 min-h-[44px]"
    >
      Con có mã gia đình 6 số
    </button>
  );
}
