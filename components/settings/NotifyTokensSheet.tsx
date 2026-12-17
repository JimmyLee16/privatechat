"use client";

// NotifyTokensSheet — Settings → "Kết nối iOS (Shortcuts)" (bảng
// notify_tokens, migration 0007 — RLS owner-only). Token cho iOS Shortcuts
// poll GET /api/notify/check — route trả CHỈ counts {unread,
// pending_requests, missed_calls} (metadata, không nội dung E2E). Trước
// Wave 5 chưa có UI — user phải tự insert token bằng tay. Audit L3: token
// trong URL query (?key=) leak vào logs/proxies → sheet hướng dẫn dùng
// header `x-notify-token` (route đọc header TRƯỚC, ?key= chỉ còn là
// fallback cho shortcut cũ).
//
// Schema 0007: user_id là PRIMARY KEY → tối đa 1 token mỗi user. "Tạo token
// mới" khi đã có token = upsert on user_id (rotate). Token hiển thị đầy đủ
// ĐÚNG 1 LẦN khi tạo; sau đó list chỉ hiện dạng rút gọn (4 ký tự đầu + …).

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { ListRow, RowIcon } from "@/components/ui/ListRow";
import { Sheet } from "@/components/ui/Sheet";
import { showToast } from "@/lib/push/toast";
import { useChatStore } from "@/lib/stores/chat";
import { createClient } from "@/lib/supabase/client";

type TokenRow = { token: string; label: string | null; created_at: string };

/** Token vừa tạo — hiện đầy đủ đúng 1 lần cho tới khi user đóng card. */
type FreshToken = { token: string; label: string | null };

export function NotifyTokensSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const me = useChatStore((s) => s.me);
  const [tokens, setTokens] = useState<TokenRow[] | null>(null); // null = loading
  const [error, setError] = useState(false);
  const [label, setLabel] = useState("");
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState<FreshToken | null>(null);
  /** Token đang ở bước confirm thứ 2 (bấm lần nữa mới thực sự xoá). */
  const [armed, setArmed] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  // Reset mỗi lần sheet mở — render-phase adjust (pattern BackupSheet).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setTokens(null);
      setError(false);
      setLabel("");
      setCreating(false);
      setFresh(null);
      setArmed(null);
      setDeleting(null);
    }
  }

  const load = useCallback(async (): Promise<TokenRow[] | null> => {
    // RLS nt_select owner-only (0007) tự lọc — không cần .eq("user_id").
    const { data, error: e } = await createClient()
      .from("notify_tokens")
      .select("token, label, created_at")
      .order("created_at", { ascending: false });
    if (e) return null;
    return (data ?? []) as TokenRow[];
  }, []);

  // Fetch 1 lần mỗi lần sheet mở.
  useEffect(() => {
    if (!open) return;
    let dead = false;
    void load().then((rows) => {
      if (dead) return;
      if (rows) {
        setTokens(rows);
        setError(false);
      } else setError(true);
    });
    return () => {
      dead = true;
    };
  }, [open, load]);

  async function handleCreate() {
    if (creating || !me) return;
    setCreating(true);
    try {
      const token = crypto.randomUUID();
      const cleanLabel = label.trim() || null;
      // user_id là PK (0007) → tối đa 1 token/user: upsert = rotate khi đã
      // có (nt_insert + nt_update đều owner-only, RLS chặn user khác).
      const { error: e } = await createClient()
        .from("notify_tokens")
        .upsert(
          { user_id: me, token, label: cleanLabel },
          { onConflict: "user_id" },
        );
      if (e) throw new Error(e.message);
      setFresh({ token, label: cleanLabel });
      setLabel("");
      const rows = await load();
      if (rows) setTokens(rows);
      showToast("Đã tạo token mới 🔑");
    } catch {
      showToast("⚠️ Không tạo được token — thử lại");
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(token: string) {
    if (deleting) return;
    setDeleting(token);
    setArmed(null);
    try {
      // RLS nt_delete owner-only (0007).
      const { error: e } = await createClient()
        .from("notify_tokens")
        .delete()
        .eq("token", token);
      if (e) throw new Error(e.message);
      if (fresh?.token === token) setFresh(null);
      showToast("Đã xoá token ✓");
      const rows = await load();
      if (rows) setTokens(rows);
    } catch {
      showToast("⚠️ Không xoá được — thử lại");
    } finally {
      setDeleting(null);
    }
  }

  async function copyText(text: string, okMsg: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(okMsg);
    } catch {
      showToast("⚠️ Không sao chép được — chép tay giúp");
    }
  }

  const retry = () => {
    setTokens(null);
    setError(false);
    void load().then((rows) => {
      if (rows) setTokens(rows);
      else setError(true);
    });
  };

  // Nút xoá 2 bước: bấm 1 → "Xoá?" đỏ, bấm 2 → chạy (pattern StorageSheet).
  function deleteButton(token: string) {
    const isArmed = armed === token;
    const isBusy = deleting === token;
    return (
      <button
        type="button"
        disabled={deleting !== null}
        onClick={() =>
          isArmed ? void handleDelete(token) : setArmed(token)
        }
        className={`min-h-[44px] shrink-0 rounded-full px-4 text-[13px] font-bold transition-all active:scale-[0.97] disabled:opacity-50 ${
          isArmed
            ? "border border-red-400/30 bg-red-500/15 text-red-500 dark:text-red-400"
            : "border border-rose-400/25 bg-rose-400/10 text-rose-400"
        }`}
      >
        {isBusy ? "Đang xoá…" : isArmed ? "Xoá?" : "Xoá"}
      </button>
    );
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const list = tokens ?? [];

  return (
    <Sheet open={open} onClose={onClose} title="📱 Kết nối iOS (Shortcuts)">
      <div className="flex flex-col gap-4 px-1 pb-2">
        <p className="text-[13px] leading-relaxed font-medium text-foreground/55">
          Tạo token để phím tắt iOS (Shortcuts) đọc{" "}
          <b>số tin chưa đọc, tin chờ duyệt và cuộc gọi nhỡ</b> — không phải
          nội dung tin nhắn.
        </p>

        {/* Tạo token mới — label optional */}
        <div className="space-y-3 rounded-2xl border border-line bg-surface-2/50 p-4">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            type="text"
            maxLength={60}
            placeholder="Vd: iPhone của Mẹ"
            aria-label="Tên thiết bị (không bắt buộc)"
            className="w-full min-h-[44px] rounded-full border border-line bg-surface px-4 text-sm font-medium text-foreground placeholder:text-foreground/40 focus:border-accent/60 focus:outline-none"
          />
          {list.length > 0 ? (
            <p className="text-[12px] leading-snug font-medium text-amber-500">
              ⚠️ Tạo token mới sẽ thay thế token hiện có — phím tắt đang dùng
              token cũ sẽ ngừng hoạt động.
            </p>
          ) : null}
          <Button
            variant="primary"
            full
            icon={<Icon name="plus" size={16} />}
            loading={creating}
            disabled={!me}
            onClick={() => void handleCreate()}
          >
            {creating ? "Đang tạo…" : "Tạo token mới"}
          </Button>
        </div>

        {/* Token vừa tạo — hiện đầy đủ ĐÚNG 1 LẦN, đóng card là chỉ còn rút gọn */}
        {fresh ? (
          <div className="space-y-3 rounded-2xl border border-accent/40 bg-accent/10 p-4">
            <p className="flex items-center gap-1.5 text-[14px] font-extrabold text-accent">
              <Icon name="key" size={16} />
              Token mới — chép và lưu lại ngay
            </p>
            <button
              type="button"
              onClick={() => void copyText(fresh.token, "Đã sao chép token 📋")}
              aria-label="Sao chép token"
              className="min-h-[44px] w-full rounded-xl border border-accent/30 bg-surface px-3 py-2.5 text-left font-mono text-[13px] leading-snug break-all text-foreground"
            >
              {fresh.token}
            </button>
            <div className="space-y-1 rounded-xl border border-line bg-surface p-3 text-[12px] leading-relaxed font-medium text-foreground/70">
              <p className="font-bold text-foreground">Dán vào iOS Shortcuts:</p>
              <p>
                URL (GET):{" "}
                <span className="break-all font-mono">
                  {origin}/api/notify/check
                </span>
              </p>
              <p>
                Header:{" "}
                <span className="break-all font-mono">
                  x-notify-token: {fresh.token}
                </span>
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void copyText(fresh.token, "Đã sao chép token 📋")}
                className="min-h-[44px] flex-1 rounded-full border border-accent/30 bg-accent/15 px-4 text-[13px] font-bold text-accent transition-all hover:bg-accent/25 active:scale-[0.97]"
              >
                Sao chép token
              </button>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    `${origin}/api/notify/check`,
                    "Đã sao chép URL 📋",
                  )
                }
                className="min-h-[44px] flex-1 rounded-full border border-line bg-surface px-4 text-[13px] font-bold text-foreground/80 transition-all hover:bg-surface-2 active:scale-[0.97]"
              >
                Sao chép URL
              </button>
            </div>
            <button
              type="button"
              onClick={() => setFresh(null)}
              className="min-h-[44px] w-full rounded-full px-4 text-[13px] font-bold text-foreground/60 transition-colors hover:bg-surface-2/60"
            >
              Đã lưu token — ẩn
            </button>
          </div>
        ) : null}

        {/* Danh sách token */}
        {tokens === null && !error ? (
          <div
            className="flex animate-pulse items-center gap-3 rounded-3xl border border-line bg-surface-2/60 p-4"
            aria-label="Đang tải"
          >
            <div className="h-11 w-11 rounded-2xl bg-foreground/10" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-32 rounded-full bg-foreground/10" />
              <div className="h-3 w-24 rounded-full bg-foreground/10" />
            </div>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
            <p className="text-sm font-semibold text-foreground/60">
              Không tải được danh sách token
            </p>
            <button
              type="button"
              onClick={retry}
              className="min-h-[44px] rounded-full px-3 text-[13px] font-bold text-accent hover:bg-surface"
            >
              Thử lại
            </button>
          </div>
        ) : list.length === 0 && !fresh ? (
          <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line bg-surface-2 text-foreground/40">
              <Icon name="smartphone" size={20} />
            </div>
            <p className="text-sm font-semibold text-foreground/60">
              Chưa có token nào
            </p>
            <p className="text-xs font-medium text-foreground/45">
              Tạo token đầu tiên để kết nối phím tắt iOS
            </p>
          </div>
        ) : (
          <div className="divide-y divide-line/60 overflow-hidden rounded-3xl border border-line bg-surface shadow-sm">
            {list.map((t) => (
              <ListRow
                key={t.token}
                leading={
                  <RowIcon
                    icon={<Icon name="smartphone" size={20} />}
                    className={
                      armed === t.token
                        ? "border-red-400/30 bg-red-400/10 text-red-400"
                        : "border-indigo-400/25 bg-indigo-400/10 text-indigo-400"
                    }
                  />
                }
                title={t.label ?? "Thiết bị không tên"}
                subtitle={
                  armed === t.token
                    ? "Bấm “Xoá?” lần nữa để xác nhận"
                    : `Thêm ${new Date(t.created_at).toLocaleDateString(
                        "vi-VN",
                        { day: "numeric", month: "long", year: "numeric" },
                      )} · ${t.token.slice(0, 4)}…`
                }
                trailing={deleteButton(t.token)}
              />
            ))}
          </div>
        )}

        <p className="px-1 text-[12px] leading-relaxed font-medium text-foreground/50">
          🔒 Token chỉ hiện đầy đủ một lần — lưu lại khi tạo. Ai có token đọc
          được <b>số tin chưa đọc</b> (không nội dung). Nên gửi qua header{" "}
          <span className="font-mono">x-notify-token</span> thay vì{" "}
          <span className="font-mono">?key=</span> để token không lọt vào
          lịch sử URL, log máy chủ.
        </p>
      </div>
    </Sheet>
  );
}
