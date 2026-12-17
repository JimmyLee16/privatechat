"use client";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Sheet } from "@/components/ui/Sheet";
import { useConversations } from "@/lib/hooks/use-conversations";
import {
  createConversation,
  useUserSearch,
} from "@/lib/hooks/use-user-search";
import { showToast } from "@/lib/push/toast";
import { useChatStore } from "@/lib/stores/chat";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ContactRow } from "./ContactRow";
import { SearchBar } from "./SearchBar";

type Mode = "dm" | "group";

/** Sheet tạo chat mới — Cá nhân (chọn 1) / Nhóm (multi-select) */
export function NewChatSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("dm");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const myRole = useChatStore((s) => s.myRole);
  const { results: contacts } = useUserSearch(query);
  const conversations = useConversations();

  const toggle = (id: string) => {
    setSelected((prev) => {
      if (mode === "dm") return [id];
      return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
    });
  };

  const start = async () => {
    if (selected.length === 0 || creating) return;
    setCreating(true);
    try {
      if (mode === "dm") {
        const peer = selected[0];
        const existing = conversations.find(
          (c) => c.kind === "dm" && c.peerId === peer && !c.approvalPending,
        );
        // Conv pending (approvalPending) → vẫn gọi RPC: nó idempotent —
        // trả conv cũ, hoặc tạo request mới nếu request trước bị denied.
        const created = existing
          ? { id: existing.id, pending: false, pendingCount: 0 }
          : await createConversation([peer]);
        onClose();
        if (created.pending) {
          // Con khởi tạo → xin ba mẹ mình; adult mở DM với bé chưa duyệt →
          // conv pending, request tới ba mẹ bé.
          showToast(
            myRole === "child"
              ? "⏳ Đã gửi yêu cầu cho ba mẹ — chờ duyệt nhé!"
              : "Đã gửi yêu cầu — chờ ba mẹ bé duyệt 👀",
          );
        }
        router.push(`/chat/${created.id}`);
        return;
      }
      const created = await createConversation(selected);
      onClose();
      showToast(
        `🎉 Đã tạo nhóm ${selected.length + 1} thành viên` +
          (created.pendingCount
            ? ` · ${created.pendingCount} người chờ ba mẹ duyệt`
            : ""),
      );
      router.push(`/chat/${created.id}`);
    } catch (e) {
      showToast(
        `⚠️ Tạo cuộc trò chuyện thất bại${e instanceof Error ? ` — ${e.message}` : ""}`,
      );
    } finally {
      setCreating(false);
    }
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    if (m === "dm" && selected.length > 1) setSelected(selected.slice(0, 1));
  };

  return (
    <Sheet open={open} onClose={onClose} title="Tin nhắn mới">
      <div className="flex flex-col gap-3.5">
        {/* Badge an toàn */}
        <div className="flex items-center gap-2.5 rounded-2xl border border-line bg-surface-2/60 p-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
            <Icon name="shield-check" size={18} filled />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-extrabold">
                Danh bạ an toàn gia đình
              </span>
              <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-accent">
                E2EE
              </span>
            </div>
            <p className="truncate text-[11px] text-foreground/55">
              Mã hoá bảo mật tự động kích hoạt
            </p>
          </div>
        </div>

        <SegmentedControl<Mode>
          aria-label="Kiểu trò chuyện"
          value={mode}
          onChange={switchMode}
          options={[
            {
              value: "dm",
              label: "Cá nhân",
              icon: <Icon name="user" size={15} />,
            },
            {
              value: "group",
              label: "Nhóm",
              icon: <Icon name="users" size={15} />,
            },
          ]}
        />

        <SearchBar
          value={query}
          onChange={setQuery}
          placeholder="Tìm bạn bè, người thân…"
        />

        {/* Chips đã chọn */}
        {selected.length > 0 && (
          <div>
            <div className="flex items-center justify-between px-1 pb-1.5">
              <span className="text-[11px] font-bold tracking-wide text-accent">
                ĐÃ CHỌN ({selected.length})
              </span>
              <button
                type="button"
                className="text-[11px] font-semibold text-foreground/45 hover:text-red-400"
                onClick={() => setSelected([])}
              >
                Xoá hết
              </button>
            </div>
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
              {selected.map((id) => {
                const c = contacts.find((x) => x.id === id);
                return (
                  <span
                    key={id}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-accent/40 bg-surface-2 py-1 pr-2.5 pl-1.5 text-[13px] font-bold text-foreground shadow-sm"
                  >
                    <Avatar emoji={c?.emoji ?? "🙂"} bg={c?.bg ?? "bg-surface-2"} path={c?.avatarUrl} size="xs" />
                    {c?.name ?? "…"}
                    <button
                      type="button"
                      aria-label={`Bỏ chọn ${c?.name ?? ""}`}
                      onClick={() => toggle(id)}
                      className="flex h-4 w-4 items-center justify-center rounded-full text-foreground/40 hover:text-foreground"
                    >
                      <Icon name="x" size={11} />
                    </button>
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Danh bạ */}
        <div>
          <div className="flex items-center gap-1.5 px-1 pb-1.5">
            <span className="h-3.5 w-1.5 rounded-full bg-accent" />
            <h2 className="text-[11px] font-extrabold tracking-wider text-foreground/55 uppercase">
              Liên hệ an toàn
            </h2>
            <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-bold text-foreground/60">
              {contacts.length}
            </span>
          </div>
          <div className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-surface shadow-sm">
            {contacts.map((c) => (
              <ContactRow
                key={c.id}
                emoji={c.emoji}
                bg={c.bg}
                path={c.avatarUrl}
                name={c.name}
                username={c.username}
                tag={
                  c.approvalPending
                    ? "Đang chờ duyệt"
                    : c.needsApproval
                      ? "Cần ba mẹ duyệt"
                      : c.tag
                }
                tagTone={c.needsApproval || c.approvalPending ? "amber" : "accent"}
                presence={undefined}
                selected={selected.includes(c.id)}
                onToggle={() => toggle(c.id)}
              />
            ))}
          </div>
        </div>

        {/* Tip cho con */}
        <div className="flex items-start gap-2.5 rounded-2xl border border-line bg-surface-2/50 p-3">
          <span className="mt-0.5 text-lg leading-none">💡</span>
          <p className="text-[12px] leading-relaxed font-medium text-foreground/60">
            Chọn liên hệ &quot;Cần ba mẹ duyệt&quot; sẽ tạo chat chờ — ba mẹ duyệt
            là nhắn được ngay!
          </p>
        </div>

        <Button
          size="lg"
          full
          disabled={selected.length === 0}
          onClick={start}
          icon={<Icon name="forum" size={20} filled />}
          className="mt-1"
        >
          {mode === "dm"
            ? "Bắt đầu trò chuyện"
            : `Tạo nhóm (${selected.length})`}
        </Button>
      </div>
    </Sheet>
  );
}
