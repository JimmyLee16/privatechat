"use client";
import { senderName, useChatStore, type Msg } from "@/lib/stores/chat";

/** Tin hệ thống giữa dòng — member add/remove/leave, nickname, rename.
 *  Render từ msg.sys (decrypt trong ciphertext — metadata event id, names
 *  resolve local qua memberMeta/profiles nên đổi nickname realtime được). */
export function SystemBubble({ msg }: { msg: Msg }) {
  // subscribe memberMeta+profiles của conv để nickname đổi re-render
  useChatStore((s) => s.memberMeta[msg.conv_id]);
  useChatStore((s) => s.profiles);
  const sys = msg.sys;
  const actor = senderName(msg.sender_id, msg.conv_id);
  const target = sys?.target ? senderName(sys.target, msg.conv_id) : "";

  let text: string;
  switch (sys?.event) {
    case "member_add":
      text = `${actor} đã thêm ${target} vào nhóm`;
      break;
    case "member_remove":
      text = `${actor} đã xoá ${target} khỏi nhóm`;
      break;
    case "leave":
      text = `${actor} đã rời nhóm`;
      break;
    case "nick":
      text = sys.value
        ? `${actor} đặt biệt danh cho ${target} là “${sys.value}”`
        : `${actor} đã xoá biệt danh của ${target}`;
      break;
    case "rename":
      text = `${actor} đã đổi tên nhóm thành “${sys.value ?? ""}”`;
      break;
    default:
      text = msg.plaintext || "";
  }
  if (!text) return null;

  return (
    <div className="flex justify-center py-1.5" data-msg-id={msg.id}>
      <span className="max-w-[85%] rounded-full border border-line bg-surface-2/70 px-3.5 py-1.5 text-center text-[11.5px] font-semibold text-foreground/55">
        {text}
      </span>
    </div>
  );
}
