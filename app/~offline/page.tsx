import Link from "next/link";
import { Icon } from "@/components/ui/Icon";

// Offline fallback — serwist precache (app/serwist/[path]/route.ts) + SW
// navigation fallback (app/sw.ts). Ngoài (app) group → không cần auth.
export default function OfflinePage() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="flex h-20 w-20 items-center justify-center rounded-full bg-surface-2 text-foreground/50">
        <Icon name="wifi" size={40} />
      </div>
      <h1 className="text-xl font-bold text-foreground">Đang offline</h1>
      <p className="max-w-xs text-sm text-foreground/60">
        Mất kết nối mạng rồi — tin nhắn sẽ gửi khi có mạng trở lại.
      </p>
      <Link
        href="/chats"
        className="mt-2 flex h-12 items-center rounded-full bg-accent px-6 font-semibold text-accent-ink transition-transform active:scale-95"
      >
        Thử lại
      </Link>
    </div>
  );
}
