// Bridge tới generated types — types/database.ts (A3). Giữ tên *Row cho
// call-site quen thuộc; nếu cần draft type cục bộ thì định nghĩa ở đây.
//
// NOTE: cột `bytea` (ciphertext, iv, wrapped_key) qua PostgREST là string
// "\x<hex>" — generated type `string` khớp. Codec: lib/db/index.ts
// (wireToBytea/byteaToWire), wire format Dexie = base64url (crypto A2).
//
// Aliases derive từ Tables<"..."> — types/database.ts là file generated,
// regenerate sẽ xoá mọi export tay thêm vào (đã xảy ra 1 lần).

import type { Tables } from "@/types/database";

export type ProfileRow = Tables<"profiles">;
export type ConversationRow = Tables<"conversations">;
export type ConversationMemberRow = Tables<"conversation_members">;
export type ConversationMemberKeyRow = Tables<"conversation_member_keys">;
export type MessageRow = Tables<"messages">;
export type MessageReactionRow = Tables<"message_reactions">;
export type CallLogRow = Tables<"call_logs">;
