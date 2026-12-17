"use client";
import { ChatsHeader, type ChatFilter } from "@/components/chats/ChatsHeader";
import { ConversationList } from "@/components/chats/ConversationList";
import { LinkFamilyBanner } from "@/components/family/LinkFamilyBanner";
import { Icon } from "@/components/ui/Icon";
import { InstallPrompt } from "@/components/ui/InstallPrompt";
import { useConversations } from "@/lib/hooks/use-conversations";
import Link from "next/link";
import { useState } from "react";

// /chats — màn chính: header + search + filter + list + FAB soạn tin mới
export default function ChatsPage() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ChatFilter>("all");
  const conversations = useConversations();
  const unreadTotal = conversations.reduce((s, c) => s + c.unread, 0);

  return (
    <>
      <ChatsHeader
        query={query}
        onQuery={setQuery}
        filter={filter}
        onFilter={setFilter}
        unreadTotal={unreadTotal}
      />
      <LinkFamilyBanner />
      <main className="flex-1 pb-24">
        <ConversationList
          conversations={conversations}
          query={query}
          filter={filter}
        />
      </main>

      {/* FAB — tin nhắn mới (nâng lên khỏi floating tab bar) */}
      <Link
        href="/new"
        aria-label="Soạn tin nhắn mới"
        className="fixed right-5 bottom-24 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-accent text-accent-ink shadow-lg shadow-accent/30 ring-4 ring-background transition-all duration-200 hover:brightness-110 active:scale-90 md:right-[calc(50%-224px+20px)]"
      >
        <Icon name="compose" size={24} />
      </Link>

      <InstallPrompt />
    </>
  );
}
