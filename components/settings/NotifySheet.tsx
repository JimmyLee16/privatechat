"use client";

// NotifySheet — tuỳ chỉnh thông báo đẩy per-type (profiles.notify_prefs,
// migration 0033: null / thiếu key = bật). 5 toggle loại (message/call/
// request/security/family_join) + "Hiện tên người gửi": server (lib/push/notify.ts) tự
// bỏ user đã tắt loại đó và strip sender_name khỏi payload cho nhóm tắt
// tên. Tắt loại nào vẫn thấy trong app (realtime) — chỉ bớt thông báo đẩy.
//
// Prefs gắn account (row profiles) → áp dụng cho mọi thiết bị. Ghi qua
// browser client (RLS profiles_update self-only), optimistic — lỗi thì
// refetch từ server để revert.

import { useCallback, useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { ListRow, RowIcon } from "@/components/ui/ListRow";
import { Sheet } from "@/components/ui/Sheet";
import { Switch } from "@/components/ui/Switch";
import { showToast } from "@/lib/push/toast";
import { useChatStore } from "@/lib/stores/chat";
import { createClient } from "@/lib/supabase/client";

/** notify_prefs shape (0033) — luôn giữ đủ 6 keys khi ghi.
 *  family_join (thành viên mới gia nhập family — push của family-link flow)
 *  do agent D3 thêm năm 2026-10-01: default true, chưa có toggle tới khi
 *  coordinator bổ sung ở đợt này. */
export interface NotifyPrefs {
  message: boolean;
  call: boolean;
  request: boolean;
  security: boolean;
  family_join: boolean;
  show_sender_name: boolean;
}

type PrefKey = keyof NotifyPrefs;

/** Đọc prefs từ jsonb — null / thiếu key / giá trị lạ = true (0033). */
function parsePrefs(raw: unknown): NotifyPrefs {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<
    PrefKey,
    unknown
  >;
  const on = (k: PrefKey) => o[k] !== false;
  return {
    message: on("message"),
    call: on("call"),
    request: on("request"),
    security: on("security"),
    family_join: on("family_join"),
    show_sender_name: on("show_sender_name"),
  };
}

const TYPE_SUB = "Tắt vẫn thấy trong app — chỉ bớt thông báo đẩy";

const TYPE_ROWS: {
  key: PrefKey;
  icon: IconName;
  tone: string;
  title: string;
}[] = [
  {
    key: "message",
    icon: "message-circle",
    tone: "border-sky-400/25 bg-sky-400/10 text-sky-500",
    title: "Tin nhắn mới",
  },
  {
    key: "call",
    icon: "phone",
    tone: "border-emerald-400/25 bg-emerald-400/10 text-emerald-500",
    title: "Cuộc gọi",
  },
  {
    key: "request",
    icon: "user-plus",
    tone: "border-amber-400/25 bg-amber-400/10 text-amber-500",
    title: "Yêu cầu kết bạn",
  },
  {
    key: "security",
    icon: "shield",
    tone: "border-purple-400/25 bg-purple-400/10 text-purple-400",
    title: "Cảnh báo bảo mật",
  },
  {
    key: "family_join",
    icon: "users",
    tone: "border-cyan-400/25 bg-cyan-400/10 text-cyan-500",
    title: "Thành viên mới gia nhập",
  },
];

export function NotifySheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const me = useChatStore((s) => s.me);
  const [prefs, setPrefs] = useState<NotifyPrefs | null>(null); // null = loading
  const [error, setError] = useState(false);

  // Reset khi sheet vừa mở — render-phase adjust (pattern BackupSheet).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setPrefs(null);
      setError(false);
    }
  }

  const load = useCallback(async (): Promise<NotifyPrefs | null> => {
    if (!me) return null;
    const { data, error: e } = await createClient()
      .from("profiles")
      .select("notify_prefs")
      .eq("id", me)
      .maybeSingle();
    if (e || !data) return null;
    return parsePrefs(data.notify_prefs);
  }, [me]);

  // Fetch 1 lần mỗi lần sheet mở.
  useEffect(() => {
    if (!open) return;
    let dead = false;
    void load().then(
      (p) => {
        if (dead) return;
        if (p) {
          setPrefs(p);
          setError(false);
        } else setError(true);
      },
      () => {
        if (!dead) setError(true);
      },
    );
    return () => {
      dead = true;
    };
  }, [open, load]);

  /** Optimistic: UI toggle ngay; update fail → refetch (revert về server).
   *  Ghi luôn đủ 5 keys để không phụ thuộc giá trị cũ trên đĩa. */
  function toggle(key: PrefKey, value: boolean) {
    if (!me || !prefs) return;
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    void createClient()
      .from("profiles")
      .update({ notify_prefs: next })
      .eq("id", me)
      .then(async ({ error: e }) => {
        if (!e) return;
        showToast("Không lưu được — thử lại", "⚠️");
        const p = await load();
        if (p) setPrefs(p);
      });
  }

  const retry = () => {
    setPrefs(null);
    setError(false);
    void load().then((p) => {
      if (p) setPrefs(p);
      else setError(true);
    });
  };

  return (
    <Sheet open={open} onClose={onClose} title="🔔 Thông báo đẩy">
      <div className="flex flex-col gap-4 px-1 pb-2">
        <p className="text-[13px] leading-relaxed font-medium text-foreground/55">
          Chọn loại sự kiện nào được bắn thông báo ra ngoài màn hình. Tắt đi
          vẫn thấy tin trong app — chỉ bớt thông báo đẩy.
        </p>

        {prefs === null && !error ? (
          /* Skeleton loading */
          <div className="space-y-2.5" aria-label="Đang tải">
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="flex animate-pulse items-center gap-3 rounded-3xl border border-line bg-surface-2/60 p-4"
              >
                <div className="h-11 w-11 rounded-2xl bg-foreground/10" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-28 rounded-full bg-foreground/10" />
                  <div className="h-3 w-40 rounded-full bg-foreground/10" />
                </div>
                <div className="h-9 w-12 rounded-full bg-foreground/10" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <p className="text-sm font-semibold text-foreground/60">
              Không tải được cài đặt thông báo
            </p>
            <button
              type="button"
              onClick={retry}
              className="min-h-[44px] rounded-full px-3 text-[13px] font-bold text-accent hover:bg-surface"
            >
              Thử lại
            </button>
          </div>
        ) : prefs ? (
          <div className="divide-y divide-line/60 overflow-hidden rounded-3xl border border-line bg-surface shadow-sm">
            {TYPE_ROWS.map((row) => (
              <ListRow
                key={row.key}
                leading={
                  <RowIcon
                    icon={<Icon name={row.icon} size={20} />}
                    className={row.tone}
                  />
                }
                title={row.title}
                subtitle={TYPE_SUB}
                trailing={
                  <Switch
                    checked={prefs[row.key]}
                    onChange={(v) => toggle(row.key, v)}
                    label={row.title}
                  />
                }
              />
            ))}

            {/* Hiện tên người gửi — subtitle dài (trung thực E2E) → row riêng
                wrap nhiều dòng, không truncate như ListRow.subtitle. */}
            <div className="flex min-h-[56px] items-center gap-3 p-4 text-left">
              <RowIcon
                icon={<Icon name="eye" size={20} />}
                className="border-rose-400/25 bg-rose-400/10 text-rose-400"
              />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-bold text-foreground">
                  Hiện tên người gửi
                </p>
                <p className="mt-0.5 text-xs leading-snug font-medium text-foreground/55">
                  Tắt → thông báo chỉ hiện “Tin nhắn mới”, không lộ tên (dữ
                  liệu notification qua Google/Apple — cân nhắc khi tắt)
                </p>
              </div>
              <Switch
                checked={prefs.show_sender_name}
                onChange={(v) => toggle("show_sender_name", v)}
                label="Hiện tên người gửi"
              />
            </div>
          </div>
        ) : null}

        <p className="px-1 text-[12px] leading-relaxed font-medium text-foreground/50">
          Áp dụng cho mọi thiết bị của bạn. Nội dung tin nhắn vẫn mã hoá
          đầu-cuối như cũ — server chỉ thấy loại sự kiện, không thấy tin.
        </p>
      </div>
    </Sheet>
  );
}
