"use client";
// Toast stack — host ở lib/push/toast (showToast/useToasts).
// Mount 1 lần trong (app)/layout: <Toast/>
import { useRouter } from "next/navigation";
import { useToasts } from "@/lib/push/toast";

export function Toast() {
  const toasts = useToasts();
  const router = useRouter();
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[90] flex flex-col items-center gap-2 px-4">
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          role="status"
          onClick={
            t.convId ? () => router.push(`/chat/${t.convId}`) : undefined
          }
          className="animate-toast-in flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2.5 text-[13px] font-bold text-foreground shadow-xl"
          style={{ pointerEvents: t.convId ? "auto" : "none" }}
        >
          {t.icon ? <span aria-hidden>{t.icon}</span> : null}
          <span>{t.text}</span>
        </button>
      ))}
    </div>
  );
}
