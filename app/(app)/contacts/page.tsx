"use client";

// /contacts — Danh bạ: member cùng family + approved contacts + người đã
// có DM conv + contact đang chờ ba mẹ duyệt. Mỗi row có nút Chat/Gọi nhanh.
// Gate child: contact chưa duyệt vẫn mở được (conv sinh ra approval_pending —
// 0022), contact đang request pending → disable + tag "Chờ duyệt". Adult mở
// DM với bé chưa duyệt giờ cũng ra conv approval_pending (request cho ba mẹ
// bé) — toast phân biệt theo role của người khởi tạo.

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyState } from "@/components/ui/EmptyState";
import { Header } from "@/components/ui/Header";
import { Icon } from "@/components/ui/Icon";
import { SearchBar } from "@/components/chats/SearchBar";
import { getSupabase } from "@/lib/realtime/channels";
import { useConversations } from "@/lib/hooks/use-conversations";
import { createConversation, myContactGate } from "@/lib/hooks/use-user-search";
import { useChatStore } from "@/lib/stores/chat";
import { showToast } from "@/lib/push/toast";

interface Contact {
  id: string;
  name: string;
  username: string;
  emoji: string;
  bg: string;
  avatarUrl: string | null;
  section: "family" | "contact" | "pending";
}

const PROFILE_COLS = "id, username, display_name, avatar_emoji, avatar_bg, avatar_url";

export default function ContactsPage() {
  const router = useRouter();
  const me = useChatStore((s) => s.me);
  const myRole = useChatStore((s) => s.myRole);
  const conversations = useConversations();
  const [query, setQuery] = useState("");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [canCall, setCanCall] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  // Chỉ re-run khi quan hệ DM/approval thật sự đổi, không theo mọi message
  // refresh của conversations array. Đổi approval vẫn invalidate đúng UI.
  const dmPeersKey = useMemo(
    () =>
      [
        ...new Set(
          conversations
            .filter((c) => c.kind === "dm" && c.peerId)
            .map((c) => `${c.peerId}:${c.approvalPending ? 1 : 0}`),
        ),
      ]
        .sort()
        .join(","),
    [conversations],
  );

  useEffect(() => {
    if (!me) return;
    let alive = true;
    void (async () => {
      const sb = getSupabase();
      const gate = await myContactGate();

      // Peer của các DM conv đã tồn tại — cũng là "contact"
      const dmPeers = dmPeersKey
        ? dmPeersKey.split(",").map((entry) => entry.split(":")[0])
        : [];

      const ids = [
        ...new Set([
          ...gate.family,
          ...gate.approved,
          ...gate.pendingRequests,
          ...dmPeers,
        ]),
      ].filter((id) => id !== me);

      const [{ data: profs }, { data: ctrl }] = await Promise.all([
        ids.length
          ? sb.from("profiles").select(PROFILE_COLS).in("id", ids)
          : Promise.resolve({ data: [] as never[] }),
        sb
          .from("child_controls")
          .select("calls_enabled")
          .eq("child_id", me)
          .maybeSingle(),
      ]);
      if (!alive) return;

      setCanCall(ctrl?.calls_enabled !== false);
      setContacts(
        (profs ?? []).map((p) => ({
          id: p.id,
          name: p.display_name ?? p.username,
          username: p.username,
          emoji: p.avatar_emoji ?? "🙂",
          bg: p.avatar_bg ?? "bg-surface-2",
          avatarUrl: p.avatar_url ?? null,
          section: gate.pendingRequests.has(p.id)
            ? "pending"
            : gate.family.has(p.id)
              ? "family"
              : "contact",
        })),
      );
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
    // dmPeersKey chỉ đổi khi peer/approval thay đổi, không theo message updates.
  }, [me, dmPeersKey]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q),
    );
  }, [contacts, query]);

  const sections = useMemo(
    () => ({
      family: filtered.filter((c) => c.section === "family"),
      contact: filtered.filter((c) => c.section === "contact"),
      pending: filtered.filter((c) => c.section === "pending"),
    }),
    [filtered],
  );

  /** Resolve convId của DM với peer (existing hoặc tạo mới). */
  const resolveConv = async (peerId: string) => {
    const existing = conversations.find(
      (c) => c.kind === "dm" && c.peerId === peerId && !c.approvalPending,
    );
    if (existing) return existing.id;
    const created = await createConversation([peerId]);
    if (created.pending) {
      // Con khởi tạo → xin ba mẹ mình; adult mở DM với bé chưa duyệt →
      // conv pending, request tới ba mẹ bé.
      showToast(
        myRole === "child"
          ? "⏳ Đã gửi yêu cầu cho ba mẹ — chờ duyệt nhé!"
          : "Đã gửi yêu cầu — chờ ba mẹ bé duyệt 👀",
      );
    }
    return created.id;
  };

  const openChat = (peerId: string) =>
    void (async () => {
      setBusy(peerId);
      try {
        router.push(`/chat/${await resolveConv(peerId)}`);
      } catch (e) {
        showToast(
          `⚠️ ${e instanceof Error ? e.message : "Không mở được chat"}`,
        );
      } finally {
        setBusy(null);
      }
    })();

  const call = (peerId: string, media: "audio" | "video") =>
    void (async () => {
      setBusy(peerId);
      try {
        router.push(`/call/${await resolveConv(peerId)}?media=${media}`);
      } catch (e) {
        showToast(
          `⚠️ ${e instanceof Error ? e.message : "Không gọi được"}`,
        );
      } finally {
        setBusy(null);
      }
    })();

  const ActionBtn = ({
    c,
    icon,
    label,
    onClick,
    disabled,
  }: {
    c: Contact;
    icon: "message-circle" | "phone" | "video";
    label: string;
    onClick: () => void;
    disabled?: boolean;
  }) => (
    <button
      type="button"
      aria-label={`${label} ${c.name}`}
      disabled={disabled || busy === c.id}
      onClick={onClick}
      className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface text-foreground/70 transition-all hover:text-accent active:scale-90 disabled:opacity-30"
    >
      <Icon name={icon} size={17} />
    </button>
  );

  const Row = ({ c }: { c: Contact }) => (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <Avatar emoji={c.emoji} bg={c.bg} path={c.avatarUrl} size="md" />
      <button
        type="button"
        onClick={() => c.section !== "pending" && openChat(c.id)}
        className="min-w-0 flex-1 text-left"
      >
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[15px] font-bold text-foreground">
            {c.name}
          </span>
          {c.section === "pending" && (
            <span className="shrink-0 rounded-full border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-600 dark:text-amber-300">
              Chờ duyệt
            </span>
          )}
          {c.section === "family" && (
            <span className="shrink-0 rounded-full bg-accent/10 px-1.5 py-0.5 text-[9px] font-bold text-accent">
              Gia đình
            </span>
          )}
        </div>
        <p className="truncate text-xs font-medium text-foreground/50">
          @{c.username}
        </p>
      </button>
      {c.section !== "pending" && (
        <div className="flex shrink-0 items-center gap-2">
          <ActionBtn
            c={c}
            icon="message-circle"
            label="Nhắn tin"
            onClick={() => openChat(c.id)}
          />
          <ActionBtn
            c={c}
            icon="phone"
            label="Gọi thoại"
            disabled={!canCall}
            onClick={() => call(c.id, "audio")}
          />
          <ActionBtn
            c={c}
            icon="video"
            label="Gọi video"
            disabled={!canCall}
            onClick={() => call(c.id, "video")}
          />
        </div>
      )}
    </div>
  );

  return (
    <>
      <Header title="Danh bạ" subtitle="Người thân và bạn bè" />
      <div className="px-4 pt-2">
        <SearchBar value={query} onChange={setQuery} />
      </div>
      <main className="flex-1 overflow-y-auto pb-28">
        {loading ? (
          <div className="py-16 text-center text-sm text-foreground/50">
            Đang tải…
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            emoji="👨‍👩‍👧"
            title={query ? "Không tìm thấy ai" : "Danh bạ trống"}
            hint="Thêm bạn qua nút soạn tin mới ở trang Chat."
          />
        ) : (
          <>
            {sections.family.length > 0 && (
              <section>
                <h2 className="px-4 pb-1 pt-4 text-[11px] font-extrabold uppercase tracking-wider text-foreground/45">
                  Gia đình
                </h2>
                {sections.family.map((c) => (
                  <Row key={c.id} c={c} />
                ))}
              </section>
            )}
            {sections.contact.length > 0 && (
              <section>
                <h2 className="px-4 pb-1 pt-4 text-[11px] font-extrabold uppercase tracking-wider text-foreground/45">
                  Danh bạ
                </h2>
                {sections.contact.map((c) => (
                  <Row key={c.id} c={c} />
                ))}
              </section>
            )}
            {sections.pending.length > 0 && (
              <section>
                <h2 className="px-4 pb-1 pt-4 text-[11px] font-extrabold uppercase tracking-wider text-foreground/45">
                  Chờ ba mẹ duyệt
                </h2>
                {sections.pending.map((c) => (
                  <Row key={c.id} c={c} />
                ))}
              </section>
            )}
          </>
        )}
      </main>
    </>
  );
}
