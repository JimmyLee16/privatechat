"use client";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Sheet } from "@/components/ui/Sheet";
import { showToast } from "@/lib/push/toast";
import { inviteFamilyMember } from "@/lib/hooks/use-family";
import { useState } from "react";

type InviteRole = "mom" | "dad" | "family_member";

/**
 * Sheet mời thành viên vào gia đình — chỉ dad/mom được mở (family page
 * gate bằng isParentRole). Gửi username + vai trò → lời mời pending chờ
 * người được mời Đồng ý/Từ chối (FamilyInviteBanner của họ).
 */
export function InviteFamilySheet({
  open,
  onClose,
}: {
  /** Sheet đang mở hay không */
  open: boolean;
  /** Đóng sheet */
  onClose: () => void;
}) {
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<InviteRole>("mom");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setUsername("");
      setRole("mom");
      setErr(null);
    }
  }

  const submit = async () => {
    if (busy) return;
    const name = username.trim().replace(/^@/, "");
    if (!name) {
      setErr("Nhập tên tài khoản cần mời");
      return;
    }
    setBusy(true);
    setErr(null);
    const r = await inviteFamilyMember(name, role);
    setBusy(false);
    if (!r.ok) {
      setErr(r.error ?? "Không gửi được lời mời — thử lại nhé");
      return;
    }
    onClose();
    showToast("Đã gửi lời mời 🎉");
  };

  return (
    <Sheet open={open} onClose={onClose} title="Mời thành viên gia đình">
      <div className="space-y-4 px-1 pb-2">
        <div className="flex items-start gap-2.5 rounded-2xl border border-line bg-surface-2/50 p-3">
          <span className="mt-0.5 text-lg leading-none">💡</span>
          <p className="text-[12px] font-medium leading-relaxed text-foreground/60">
            Người được mời sẽ nhận lời mời trong mục Gia đình và tự quyết định
            tham gia.
          </p>
        </div>

        <label className="block space-y-1.5 text-left">
          <span className="pl-2 text-xs font-bold text-foreground/80">
            Tên tài khoản
          </span>
          <input
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              setErr(null);
            }}
            type="text"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="vd: me_an"
            aria-label="Tên tài khoản cần mời"
            className="w-full min-h-[44px] rounded-full border border-line bg-surface-2/80 px-4 text-[15px] font-medium text-foreground placeholder:text-foreground/40 outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
          />
        </label>

        <div className="space-y-1.5 text-left">
          <span className="pl-2 text-xs font-bold text-foreground/80">
            Mời với vai trò
          </span>
          <SegmentedControl<InviteRole>
            aria-label="Vai trò của người được mời"
            value={role}
            onChange={setRole}
            options={[
              { value: "mom", label: "Mẹ" },
              { value: "dad", label: "Bố" },
              { value: "family_member", label: "Thành viên (ông/bà)" },
            ]}
          />
          <p className="pl-2 text-[11px] font-medium leading-relaxed text-foreground/45">
            Bố/Mẹ đọc được tin nhắn của con — Thành viên (ông/bà) chỉ chat
            cùng gia đình.
          </p>
        </div>

        {err && (
          <p className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-center text-[13px] font-semibold text-red-400">
            {err}
          </p>
        )}

        <Button
          full
          size="lg"
          loading={busy}
          disabled={!username.trim()}
          onClick={() => void submit()}
          icon={<Icon name="send" size={18} />}
        >
          Gửi lời mời
        </Button>
      </div>
    </Sheet>
  );
}
