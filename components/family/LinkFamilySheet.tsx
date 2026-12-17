"use client";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { Icon } from "@/components/ui/Icon";
import { showToast } from "@/lib/push/toast";
import { syncAudienceBackfill } from "@/lib/crypto/sender-key";
import { invalidateContactGateCache } from "@/lib/hooks/use-user-search";
import { useState } from "react";

const CODE_LEN = 8;

/**
 * Ô nhập mã gia đình 8 chữ số — dùng chung cho LinkFamilySheet + bước
 * family-code của /register.
 */
export function FamilyCodeField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <div>
      <input
        value={value}
        onChange={(e) =>
          onChange(e.target.value.replace(/\D/g, "").slice(0, CODE_LEN))
        }
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={CODE_LEN}
        placeholder="••••••••"
        aria-label="Mã gia đình 8 chữ số"
        className="w-full min-h-[56px] rounded-2xl bg-surface-2 border border-line text-center text-2xl font-mono font-extrabold tracking-[0.3em] text-foreground placeholder:text-foreground/25 outline-none focus:border-accent/60"
      />
      {error ? (
        <p className="mt-3 text-center text-[12px] font-semibold text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Sheet nhập mã gia đình 8 chữ số — dùng chung cho banner /chats + row /settings.
 * Path link-sau cho account đã register nhưng chưa thuộc family nào
 * (con thoát giữa chừng ở bước family-code, hoặc chưa được cấp mã).
 */
export function LinkFamilySheet({
  open,
  onClose,
  onLinked,
}: {
  open: boolean;
  onClose: () => void;
  onLinked?: () => void;
}) {
  const [error, setError] = useState("");
  const [code, setCode] = useState("");

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setError("");
      setCode("");
    }
  }

  const submit = async () => {
    if (!/^\d{8}$/.test(code)) {
      setError("Mã gia đình gồm 8 chữ số");
      return;
    }
    const res = await fetch("/api/family/link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error ?? "Mã chưa đúng — hỏi ba mẹ lại nha 😊");
      return;
    }
    invalidateContactGateCache();
    setError("");
    setCode("");
    onClose();
    showToast("Đã kết nối gia đình 🎉");
    onLinked?.();
    // Link manual sau khi đã có convs → wrap bù sender key cho ba mẹ ngay,
    // không chờ lần unlock sau (app chưa unlock → no-op, onUnlocked lo).
    void syncAudienceBackfill().catch(() => {});
  };

  return (
    <Sheet open={open} onClose={onClose} title="👨‍👩‍👧 Nhập mã gia đình">
      <p className="mx-auto mb-5 max-w-xs text-center text-[13px] leading-relaxed text-foreground/55">
        Ba mẹ cho con 8 chữ số này nhé — hỏi ba mẹ nếu con chưa có!
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FamilyCodeField
          value={code}
          onChange={(v) => {
            setCode(v);
            setError("");
          }}
          error={error}
        />
        <Button
          full
          size="lg"
          className="mt-4"
          disabled={code.length !== CODE_LEN}
          icon={<Icon name="key" size={18} />}
        >
          Kết nối gia đình
        </Button>
      </form>
      <p className="mt-5 flex items-center justify-center gap-1 text-[11px] font-medium text-foreground/45">
        <Icon name="key" size={12} />
        Mã do ba mẹ tạo trong phần Gia đình → Mã mời
      </p>
    </Sheet>
  );
}
