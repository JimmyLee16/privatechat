"use client";
import { NewChatSheet } from "@/components/chats/NewChatSheet";
import { useRouter } from "next/navigation";

// /new — deep-link vào sheet tạo chat mới (FAB trên /chats cũng mở route này)
export default function NewPage() {
  const router = useRouter();
  return (
    <main className="flex-1">
      <NewChatSheet open onClose={() => router.push("/chats")} />
    </main>
  );
}
