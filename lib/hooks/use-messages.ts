"use client";

// Thin binding theo path-convention — implementation + init effects
// (Dexie → render → subscribe → fetch → merge → markRead) nằm trong
// frozen-contract hook useMessages của lib/stores/chat.ts.
// reactToMessage / unsendMessage / senderName re-export để W3 swap 1 dòng.
export {
  reactToMessage,
  senderName,
  unsendMessage,
  useMessages,
} from "../stores/chat";
export type { Msg, MsgReaction, MsgStatus, ReplyTo } from "../stores/chat";
