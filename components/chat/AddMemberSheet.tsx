"use client";
import { ContactRow } from "@/components/chats/ContactRow";
import { SearchBar } from "@/components/chats/SearchBar";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import {
  myContactGate,
  notifyContactRequests,
  requestGroupMember,
  useUserSearch,
} from "@/lib/hooks/use-user-search";
import { showToast } from "@/lib/push/toast";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { addMembers } from "@/lib/stores/chat";

/** Sheet thêm thành viên — group: insert vào conv hiện tại; DM: tạo group mới
 *  gồm peer hiện tại + người được chọn (Messenger-style "create group with"). */
export function AddMemberSheet({
  convId,
  kind,
  peerId,
  existingIds,
  open,
  onClose,
}: {
  convId: string;
  kind: "dm" | "group";
  peerId?: string;
  existingIds: string[];
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { results: contacts } = useUserSearch(query);

  const available = useMemo(
    () =>
      contacts.filter(
        (c) =>
          !existingIds.includes(c.id) && (!peerId || c.id !== peerId),
      ),
    [contacts, existingIds, peerId],
  );

  const toggle = (id: string) =>
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  const confirm = async () => {
    if (!selected.length || busy) return;
    setBusy(true);
    try {
      if (kind === "group") {
        // Trusted (đã duyệt / cùng family) → thêm thẳng; còn lại xin qua RPC
        // request_group_member — server tạo contact_request đúng hướng (con
        // → ba mẹ mình, adult → ba mẹ bé), auto-join khi được duyệt.
        const gate = await myContactGate();
        const trusted = (id: string) =>
          gate.approved.has(id) || gate.family.has(id);
        const directIds = selected.filter(trusted);
        const checkIds = selected.filter((id) => !trusted(id));

        const rpcResults = await Promise.all(
          checkIds.map((id) =>
            requestGroupMember(convId, id).then((r) => ({ id, error: r.error })),
          ),
        );
        const fallbackIds: string[] = [];
        let pendingCount = 0;
        let alreadyMemberCount = 0;
        for (const { id, error } of rpcResults) {
          const msg = error?.message ?? "";
          if (!error || msg.includes("already_pending")) {
            pendingCount++;
          } else if (msg.includes("not_needed")) {
            fallbackIds.push(id);
          } else if (msg.includes("already_member")) {
            alreadyMemberCount++;
          } else {
            throw new Error(msg);
          }
        }

        const insertable = [...directIds, ...fallbackIds];
        if (insertable.length) {
          const ok = await addMembers(convId, insertable);
          if (!ok) throw new Error("add failed");
        }
        if (pendingCount > 0) {
          // Push ping "request" tới parents của các member đang chờ duyệt.
          notifyContactRequests(convId);
        }
        const added = insertable.length + alreadyMemberCount;
        if (added > 0) {
          showToast(
            `🎉 Đã thêm ${added} thành viên` +
              (pendingCount ? ` · ${pendingCount} người chờ ba mẹ duyệt` : ""),
          );
        } else if (pendingCount > 0) {
          showToast(`⏳ Đã gửi ${pendingCount} yêu cầu cho ba mẹ`);
        } else {
          showToast("⏳ Đang chờ ba mẹ duyệt");
        }
        onClose();
        return;
      }
      // DM → tạo group mới gồm peer + người chọn
      const { createConversation } = await import(
        "@/lib/hooks/use-user-search"
      );
      const newConv = await createConversation([
        ...(peerId ? [peerId] : []),
        ...selected,
      ]);
      showToast(
        `🎉 Đã tạo nhóm ${selected.length + (peerId ? 2 : 1)} thành viên` +
          (newConv.pendingCount
            ? ` · ${newConv.pendingCount} người chờ ba mẹ duyệt`
            : ""),
      );
      onClose();
      router.push(`/chat/${newConv.id}`);
    } catch {
      showToast("⚠️ Thêm thành viên thất bại — thử lại nhé");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={kind === "group" ? "Thêm thành viên" : "Tạo nhóm từ chat này"}
    >
      <div className="flex flex-col gap-3">
        <SearchBar
          value={query}
          onChange={setQuery}
          placeholder="Tìm người muốn thêm…"
        />
        <div className="max-h-[45dvh] divide-y divide-line overflow-y-auto rounded-3xl border border-line bg-surface-2/40">
          {available.length === 0 ? (
            <p className="p-5 text-center text-[13px] font-medium text-foreground/45">
              Không còn liên hệ nào để thêm
            </p>
          ) : (
            available.map((c) => (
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
                selected={selected.includes(c.id)}
                onToggle={() => toggle(c.id)}
              />
            ))
          )}
        </div>
        <Button
          size="lg"
          full
          disabled={!selected.length || busy}
          onClick={() => void confirm()}
          icon={<Icon name="user-plus" size={19} />}
        >
          {busy
            ? "Đang thêm…"
            : kind === "group"
              ? `Thêm ${selected.length ? `(${selected.length})` : ""}`
              : `Tạo nhóm ${selected.length ? `(${selected.length + 1})` : ""}`}
        </Button>
      </div>
    </Sheet>
  );
}
