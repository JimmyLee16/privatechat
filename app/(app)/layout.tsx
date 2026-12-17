// (app) — khu vực cần auth + unlock.
// proxy.ts chặn session server-side; AppGate (client) init chat store +
// render UnlockScreen overlay khi identity key chưa unwrap.
import { AppShell } from "@/components/AppShell";
import { ActiveCallPill } from "@/components/call/ActiveCallPill";
import { IncomingCall } from "@/components/call/IncomingCall";
import { OverLimitGate } from "@/components/family/OverLimitGate";
import { BottomTabs } from "@/components/ui/BottomTabs";
import { NotificationPrompt } from "@/components/ui/NotificationPrompt";
import { AppGate } from "./gate";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <AppShell>
      {children}
      {/* Mount points — IncomingCall self-mount (null khi idle); prompts tự ẩn */}
      <AppGate />
      <IncomingCall />
      <ActiveCallPill />
      <NotificationPrompt />
      <BottomTabs />
      {/* Screen-time gate (0031) — self-mount qua useMyUsage, null khi chưa vượt hạn */}
      <OverLimitGate />
    </AppShell>
  );
}
