"use client";
// AppShell — khung ngoài của (app). Chat/… giữ cột max-w-md kiểu messenger;
// routes /games/* thoát shell → full màn hình immersive responsive.

import { cn } from "@/lib/utils/cn";
import { usePathname } from "next/navigation";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const immersive = pathname === "/games" || pathname.startsWith("/games/");
  return (
    <div
      className={cn(
        "flex min-h-dvh w-full flex-col bg-background",
        immersive
          ? ""
          : "mx-auto max-w-md border-x border-line shadow-2xl",
      )}
    >
      {children}
    </div>
  );
}
