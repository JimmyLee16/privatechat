"use client";

// /family — dashboard gia đình (parent):
// banner "Chế độ Ba Mẹ" + danh sách con (ChildCard) + yêu cầu duyệt
// (ContactRequestCard) + mã gia đình (InviteCodeCard) + tạo tài khoản con.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useFamily } from "@/lib/hooks/use-family";
import { usePresence } from "@/lib/hooks/use-presence";
import { createClient } from "@/lib/supabase/client";
import { showToast } from "@/lib/push/toast";
import { isParentRole, type ProfileLite } from "@/lib/stores/family";
import { ChildCard } from "@/components/family/ChildCard";
import { ContactRequestCard } from "@/components/family/ContactRequestCard";
import { DecidedRequestRow } from "@/components/family/DecidedRequestRow";
import { FamilyInviteBanner } from "@/components/family/FamilyInviteBanner";
import { InviteCodeCard } from "@/components/family/InviteCodeCard";
import { InviteFamilySheet } from "@/components/family/InviteFamilySheet";
import { RecoveryCodeCard } from "@/components/family/RecoveryCodeCard";
import {
  Card,
  EmojiAvatar,
  SectionTitle,
  timeAgo,
} from "@/components/family/_shared";
import { Icon } from "@/components/ui/Icon";
import type { Tables } from "@/types/database";

type KeyResetRow = Pick<
  Tables<"key_reset_requests">,
  "id" | "user_id" | "requested_at" | "status"
>;

const EMOJI_CHOICES = ["🦊", "🐰", "🐼", "🐱", "🐧", "🦖"];

export default function FamilyPage() {
  const {
    family,
    myRole,
    members,
    children,
    requests,
    decidedRequests,
    loading,
    error,
    decideRequest,
    rotateInvite,
    createChild,
  } = useFamily();
  // M12 — presence:fam:{familyId} (auto-scope): parent xem con online.
  // Chấm xanh trên ChildCard; show_presence=false → map rỗng (reciprocity).
  const presence = usePresence();

  const [adding, setAdding] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [emoji, setEmoji] = useState(EMOJI_CHOICES[0]);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{
    username: string;
    initial_password: string;
  } | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);

  // ---- Yêu cầu đặt lại khoá (key reset) ----
  const [keyResets, setKeyResets] = useState<KeyResetRow[]>([]);
  const [resetProfiles, setResetProfiles] = useState<
    Record<string, ProfileLite>
  >({});

  const fetchKeyResets = useCallback(async () => {
    const supabase = createClient();
    // RLS: parent cùng family đọc được key_reset_requests.
    const { data } = await supabase
      .from("key_reset_requests")
      .select("id, user_id, requested_at, status")
      .eq("status", "pending")
      .order("requested_at", { ascending: false });
    const rows = data ?? [];
    setKeyResets(rows);
    if (rows.length === 0) {
      setResetProfiles({});
      return;
    }
    // Join profiles trực tiếp (RLS profiles_select) — requester thường là con,
    // nhưng cũng có thể là co-parent.
    const { data: profs } = await supabase
      .from("profiles")
      .select("id, username, display_name, avatar_emoji, avatar_bg, avatar_url")
      .in(
        "id",
        rows.map((r) => r.user_id),
      );
    const map: Record<string, ProfileLite> = {};
    for (const p of profs ?? []) map[p.id] = p;
    setResetProfiles(map);
  }, []);

  useEffect(() => {
    // setTimeout(0) — set-state-in-effect cấm gọi hàm chứa setState đồng bộ.
    const t = setTimeout(() => void fetchKeyResets(), 0);
    return () => clearTimeout(t);
  }, [fetchKeyResets]);

  async function decideKeyReset(reqId: string, approve: boolean) {
    // RPC arg trong schema là p_req (không phải req_id như contract ban đầu).
    const { error: rpcErr } = await createClient().rpc(
      approve ? "approve_key_reset" : "deny_key_reset",
      { p_req: reqId },
    );
    if (rpcErr) throw new Error("Không xử lý được — thử lại");
    showToast(approve ? "Đã cho phép đặt lại khoá 🔑" : "Đã từ chối yêu cầu");
    await fetchKeyResets();
  }

  async function submitChild() {
    setFormErr(null);
    setCreating(true);
    try {
      const r = await createChild({
        username,
        display_name: displayName || undefined,
        avatar_emoji: emoji,
      });
      setCreated({ username: r.username, initial_password: r.initial_password });
      setAdding(false);
      setUsername("");
      setDisplayName("");
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "Có lỗi xảy ra");
    } finally {
      setCreating(false);
    }
  }

  async function onRotate() {
    setRotating(true);
    try {
      return await rotateInvite();
    } finally {
      setRotating(false);
    }
  }

  if (!loading && myRole === "child") {
    return (
      <div className="min-h-dvh bg-background flex flex-col items-center justify-center px-6 text-center gap-3">
        <span className="flex h-20 w-20 items-center justify-center rounded-3xl bg-surface-2 text-accent">
          <Icon name="shield" size={40} />
        </span>
        <h1 className="text-lg font-bold text-foreground">
          Trang này dành cho ba mẹ
        </h1>
        <p className="text-sm text-foreground/60">
          Con vẫn chat bình thường nhé — ba mẹ xem từ máy của mình.
        </p>
        <Link
          href="/chats"
          className="mt-2 rounded-full bg-accent px-6 py-3 text-sm font-bold text-accent-ink shadow-lg active:scale-95 transition-transform"
        >
          Về danh sách chat
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-40 flex items-center justify-between px-4 h-16 bg-background/80 backdrop-blur-md safe-top">
        <Link
          href="/settings"
          aria-label="Quay lại Cài đặt"
          className="w-10 h-10 rounded-full flex items-center justify-center text-foreground hover:bg-surface-2/60 active:scale-95 transition-all"
        >
          <Icon name="back" size={22} />
        </Link>
        <h1 className="text-lg font-extrabold text-foreground tracking-tight flex items-center gap-1.5">
          Gia đình
          <span className="inline-block w-2 h-2 rounded-full bg-accent" />
        </h1>
        <span className="w-10" />
      </header>

      <main className="flex-1 px-4 pt-2 pb-8 space-y-6 max-w-md w-full mx-auto">
        {/* Lời mời gia đình đang chờ mình quyết định */}
        <FamilyInviteBanner />

        {/* Welcome banner */}
        <section className="relative overflow-hidden bg-gradient-to-r from-surface to-surface-2 border border-line rounded-3xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-accent px-2.5 py-0.5 rounded-full bg-accent/10 border border-accent/20">
                  Chế độ Ba Mẹ
                </span>
                <span className="flex items-center text-xs text-foreground/60 font-medium">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block mr-1.5 animate-pulse" />
                  An toàn 100%
                </span>
              </div>
              <h2 className="text-lg font-bold text-foreground pt-1">
                Bảo vệ con yêu an tâm ✨
              </h2>
              <p className="text-sm text-foreground/60">
                Theo dõi kết nối và quyền trò chuyện của các bé
              </p>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-accent/15 flex items-center justify-center text-accent shadow-inner shrink-0 ml-2">
              <Icon name="shield" size={26} />
            </div>
          </div>
        </section>

        {/* Mời thành viên (chỉ dad/mom) */}
        {isParentRole(myRole) && (
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="w-full min-h-[56px] border border-line bg-surface hover:bg-surface-2 rounded-3xl p-4 flex items-center gap-2.5 transition-all duration-200 active:scale-[0.98]"
          >
            <span className="w-7 h-7 rounded-full bg-accent/15 text-accent flex items-center justify-center shrink-0">
              <Icon name="user-plus" size={18} />
            </span>
            <span className="flex-1 text-left text-sm font-bold text-foreground tracking-wide">
              Mời Bố/Mẹ/Thành viên
            </span>
            <Icon name="chevron-right" size={18} className="text-foreground/35" />
          </button>
        )}

        {/* Con cái */}
        <section className="space-y-3">
          <SectionTitle
            icon="users"
            trailing={
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-surface-2 text-accent">
                {children.length} thành viên
              </span>
            }
          >
            Con cái
          </SectionTitle>
          <div className="space-y-2.5">
            {children.map((c) => (
              <ChildCard
                key={c.id}
                name={c.display_name ?? c.username}
                username={c.username}
                emoji={c.avatar_emoji}
                bg={c.avatar_bg}
                path={c.avatar_url}
                online={presence[c.id] === "online"}
                href={`/family/${c.id}`}
              />
            ))}
            {!loading && children.length === 0 && (
              <p className="text-sm text-foreground/50 text-center py-3">
                Chưa có tài khoản con nào
              </p>
            )}
            {/* Thêm con */}
            <button
              type="button"
              onClick={() => setAdding((v) => !v)}
              className="w-full min-h-[56px] border-2 border-dashed border-accent/40 hover:border-accent/70 bg-accent/5 hover:bg-accent/10 rounded-3xl p-4 flex items-center justify-center gap-2.5 transition-all duration-200 active:scale-[0.98]"
            >
              <span className="w-7 h-7 rounded-full bg-accent text-accent-ink flex items-center justify-center font-bold">
                <Icon name="plus" size={18} />
              </span>
              <span className="text-sm font-bold text-accent tracking-wide">
                Thêm tài khoản con
              </span>
            </button>
          </div>

          {/* Form tạo con inline */}
          {adding && (
            <Card className="p-5 space-y-4">
              <h3 className="text-sm font-bold text-foreground">
                Tạo tài khoản cho bé
              </h3>
              <div className="space-y-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-foreground/60">
                    Username (con dùng để đăng nhập)
                  </span>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="vd: be_an"
                    className="w-full min-h-[44px] rounded-2xl bg-surface-2 border border-line px-4 text-[15px] text-foreground outline-none focus:border-accent/60"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-foreground/60">
                    Tên hiển thị (tuỳ chọn)
                  </span>
                  <input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="vd: An"
                    className="w-full min-h-[44px] rounded-2xl bg-surface-2 border border-line px-4 text-[15px] text-foreground outline-none focus:border-accent/60"
                  />
                </label>
                <div className="space-y-1">
                  <span className="text-xs font-semibold text-foreground/60">
                    Avatar emoji
                  </span>
                  <div className="flex gap-2">
                    {EMOJI_CHOICES.map((e) => (
                      <button
                        key={e}
                        type="button"
                        onClick={() => setEmoji(e)}
                        className={`w-11 h-11 rounded-2xl text-xl border transition-all active:scale-90 ${
                          emoji === e
                            ? "bg-accent/20 border-accent/50"
                            : "bg-surface-2 border-line"
                        }`}
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {formErr && <p className="text-xs text-rose-500">{formErr}</p>}
              <button
                type="button"
                disabled={creating || !username.trim()}
                onClick={() => void submitChild()}
                className="w-full min-h-[48px] rounded-full bg-accent text-accent-ink font-bold text-sm transition-all active:scale-95 disabled:opacity-50"
              >
                {creating ? "Đang tạo…" : "Tạo tài khoản"}
              </button>
            </Card>
          )}

          {/* Kết quả tạo con — hiện password 1 lần */}
          {created && (
            <Card className="p-5 space-y-3 border-emerald-500/30">
              <div className="flex items-center gap-3">
                <EmojiAvatar emoji="🎉" size={40} />
                <div>
                  <p className="text-sm font-bold text-foreground">
                    Đã tạo tài khoản @{created.username}
                  </p>
                  <p className="text-xs text-foreground/60">
                    Ghi lại mật khẩu ban đầu cho bé (chỉ hiện 1 lần):
                  </p>
                </div>
              </div>
              <code className="block w-full rounded-2xl bg-surface-2 border border-line px-4 py-3 text-xs font-mono text-accent break-all select-all">
                {created.initial_password}
              </code>
              <button
                type="button"
                onClick={() => setCreated(null)}
                className="w-full min-h-[44px] rounded-full bg-surface-2 text-foreground/80 text-sm font-medium border border-line"
              >
                Đã ghi lại
              </button>
            </Card>
          )}
        </section>

        {/* Yêu cầu đặt lại khoá — ưu tiên cao hơn contact requests */}
        {keyResets.length > 0 && (
          <section className="space-y-3 pt-1">
            <SectionTitle
              icon="key"
              trailing={
                <span className="text-[11px] font-semibold text-rose-500 dark:text-rose-300 bg-rose-500/10 px-2 py-0.5 rounded-full border border-rose-500/20">
                  Cần ba mẹ quyết định
                </span>
              }
            >
              Yêu cầu đặt lại khoá ({keyResets.length})
            </SectionTitle>
            {keyResets.map((r) => (
              <KeyResetCard
                key={r.id}
                request={r}
                profile={resetProfiles[r.user_id]}
                onApprove={(id) => decideKeyReset(id, true)}
                onReject={(id) => decideKeyReset(id, false)}
              />
            ))}
          </section>
        )}

        {/* Yêu cầu duyệt */}
        {(requests.length > 0 || loading) && (
          <section className="space-y-3 pt-1">
            <SectionTitle
              icon="hourglass"
              trailing={
                requests.length > 0 ? (
                  <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20">
                    Cần phụ huynh xem xét
                  </span>
                ) : undefined
              }
            >
              Yêu cầu duyệt ({requests.length})
            </SectionTitle>
            {requests.map((r) => (
              <ContactRequestCard
                key={r.id}
                request={r}
                onApprove={(id) => decideRequest(id, true)}
                onReject={(id) => decideRequest(id, false)}
              />
            ))}
          </section>
        )}

        {/* Audit: request đã quyết gần đây — "Bố/Mẹ đã duyệt lúc…" */}
        {decidedRequests.length > 0 && (
          <section className="space-y-3 pt-1">
            <SectionTitle icon="check-check">
              Đã xử lý gần đây ({decidedRequests.length})
            </SectionTitle>
            <Card className="divide-y divide-line/60">
              {decidedRequests.map((r) => (
                <DecidedRequestRow key={r.id} request={r} members={members} />
              ))}
            </Card>
          </section>
        )}

        {/* Mã gia đình */}
        <section className="space-y-3 pt-1">
          <SectionTitle
            icon="key"
            trailing={
              <span className="text-xs font-semibold text-accent">
                Bảo mật mã hoá
              </span>
            }
          >
            Mã gia đình
          </SectionTitle>
          <InviteCodeCard
            code={family?.invite_code ?? null}
            expiresAt={family?.invite_expires_at ?? null}
            rotating={rotating}
            onRotate={onRotate}
          />
          <p className="text-[11px] text-foreground/45 px-2 leading-relaxed">
            Bé tự đăng ký trên máy của bé → nhập mã này để vào gia đình.
            Mã hết hạn sau 24 giờ.
          </p>
        </section>

        {/* Mã khôi phục TOTP — đọc cho con khi con "không mở được khoá" */}
        <section className="space-y-3 pt-1">
          <SectionTitle
            icon="shield"
            trailing={
              <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-300">
                Tự đổi 90s
              </span>
            }
          >
            Mã khôi phục
          </SectionTitle>
          <RecoveryCodeCard />
          <p className="text-[11px] text-foreground/45 px-2 leading-relaxed">
            Khi bé bấm &quot;Tôi không mở được khoá&quot;, đọc mã này cho bé nhập
            là được vào lại ngay — không cần chờ. Mã tự đổi nên mã cũ không dùng
            lại được.
          </p>
        </section>

        {error && (
          <p className="text-center text-xs text-rose-500">{error}</p>
        )}

        {/* Footer trust note */}
        <footer className="pt-4 pb-2 flex flex-col items-center gap-3">
          <div className="w-full max-w-sm px-4 py-3 rounded-full bg-surface border border-line shadow-inner flex items-center justify-center gap-2 text-center">
            <Icon name="lock" size={16} className="text-accent shrink-0" />
            <p className="text-xs text-foreground/60 font-medium leading-tight">
              Ba mẹ chỉ đọc tin nhắn con gửi — tin của bạn bè vẫn riêng tư
            </p>
          </div>
          <p className="text-[11px] text-foreground/40 text-center">
            PrivateChat Family Edition · Bảo mật đầu cuối E2EE
          </p>
        </footer>
      </main>

      <InviteFamilySheet
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
      />
    </div>
  );
}

// KeyResetCard — card hồng: "{tên} đã yêu cầu đặt lại khoá" + Duyệt/Từ chối
// → RPC approve_key_reset / deny_key_reset (RLS: co-parent cùng family).
function KeyResetCard({
  request,
  profile,
  onApprove,
  onReject,
}: {
  request: KeyResetRow;
  profile?: ProfileLite;
  onApprove: (requestId: string) => Promise<void> | void;
  onReject: (requestId: string) => Promise<void> | void;
}) {
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const name = profile?.display_name ?? profile?.username ?? "Thành viên";

  async function act(kind: "approve" | "reject") {
    if (busy) return;
    setBusy(kind);
    setErr(null);
    try {
      if (kind === "approve") await onApprove(request.id);
      else await onReject(request.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Có lỗi xảy ra");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="bg-surface border border-rose-500/25 rounded-3xl p-5 space-y-4 relative overflow-hidden">
      <div className="absolute -top-10 -right-10 w-28 h-28 bg-rose-500/10 rounded-full blur-2xl pointer-events-none" />
      {/* Header pill + time */}
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-bold">
          <Icon name="key" size={14} />
          Đặt lại khoá mã hoá
        </span>
        <span className="text-xs text-foreground/50">
          đã yêu cầu {timeAgo(request.requested_at)}
        </span>
      </div>
      {/* Chi tiết */}
      <div className="flex items-start gap-3.5 bg-surface-2/70 p-3.5 rounded-2xl border border-line">
        <EmojiAvatar
          emoji={profile?.avatar_emoji}
          bg={profile?.avatar_bg}
          path={profile?.avatar_url}
          size={44}
        />
        <div className="space-y-1 min-w-0">
          <p className="text-sm text-foreground font-medium leading-snug">
            <span className="text-accent font-bold">{name}</span> không mở được
            khoá và xin đặt lại để vào lại.
          </p>
          <p className="text-xs text-foreground/60 flex items-center gap-1">
            <Icon name="alert" size={14} />
            Sau khi đặt lại, tin nhắn cũ của {name} sẽ không đọc lại được
          </p>
        </div>
      </div>
      {err && <p className="text-xs text-rose-500 px-1">{err}</p>}
      {/* Actions */}
      <div className="flex items-center justify-end gap-2.5 pt-1">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void act("reject")}
          className="min-h-[44px] bg-surface-2 hover:bg-surface-2/70 text-foreground/80 px-5 rounded-full text-sm font-medium transition-all duration-150 active:scale-95 border border-line disabled:opacity-50"
        >
          Từ chối
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void act("approve")}
          className="min-h-[44px] bg-accent hover:bg-accent-soft text-accent-ink px-6 rounded-full text-sm font-bold shadow-lg shadow-accent/20 transition-all duration-150 active:scale-95 flex items-center gap-1.5 disabled:opacity-50"
        >
          <Icon name="check" size={16} />
          {busy === "approve" ? "Đang duyệt…" : "Duyệt"}
        </button>
      </div>
    </div>
  );
}
