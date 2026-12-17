// content-filter.ts — che từ thô tục/nhạy cảm LÚC RENDER trên máy của con
// (child_controls.content_filter_enabled — parent control). Chat mã hoá
// đầu-cuối nên máy chủ không bao giờ thấy plaintext: bộ lọc chạy thuần
// client sau khi giải mã, KHÔNG gửi/ghi gì lên server (pattern đọc
// own-controls giống lib/games/enabled.ts).
//
// maskText = token-scan: chỉ thay token khớp bằng "•" lặp đúng độ dài
// token gốc, giữ nguyên toàn bộ format/emoji/dấu câu/URL của phần còn lại.

import { childControlsFor } from "../hooks/use-family";
import { useChatStore } from "../stores/chat";
import { useEffect, useState } from "react";

/**
 * Wordlist tiếng Việt, lowercase, có dấu — normalizeVi (bên dưới) tự bắt
 * biến thể gõ không dấu ("đm" ~ "dm"). Tầm trung thực: các từ tục +
 * nhạy cảm phổ biến nhất, không cực đoan. (mở rộng: thêm vào mảng)
 *
 * LƯU Ý trước khi thêm từ — normalize bắt cả từ lành gõ không dấu, đã
 * CÂN NHẮC và cố tình KHÔNG đưa các từ sau (false-positive nghiêm trọng):
 * "đĩ" (~"đi"), "ngu" (~"ngủ"), "đụ" (~"du lịch"), "đéo" (~"đeo"),
 * "buồi" (~"buổi"), "má" (~"ma"), "chó", "cu", "lỏ" (~"lo"), "khốn"
 * (~"khôn"), "dâm" (~"đàm"), "đái" (~"dài"), "cứt/cút" (~"cut"),
 * "ass" (~class/pass), "cock" (~cocktail), "cm" (~centimet).
 * Trade-off đã chấp nhận: "cacao" (~cặc), "bia lon" (~lồn), "edit" (~địt).
 */
const RAW_WORDS: string[] = [
  // viết tắt tục phổ biến trong chat
  "đm", "dm", "đcm", "dcm", "đmm", "dmm", "dmk", "cmm",
  "cc", "cl", "vl", "vcl", "vkl", "ditme", "dume",
  // từ tục đầy đủ
  "địt", "djt", "cặc", "lồn",
  // tục/nhạy cảm tiếng Anh
  "fuck", "shit", "wtf", "bitch", "asshole", "dick", "pussy",
  "sex", "porn", "nude", "xxx", "idiot",
];

/** Token = chữ/số liên tiếp; còn lại (khoảng trắng, dấu câu, emoji) là
 * separator — được giữ nguyên y hệt trong output. */
const TOKEN_RE = /[\p{L}\p{N}_]/u;

/** URL/email bỏ qua hoàn toàn — tránh phá link + false-positive. */
const PROTECT_RE = /(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/gi;

const MAX_TOKEN = 20; // token dài hơn thường là id/hash — bỏ qua

/** lowercase + NFD strip combining marks (đ→d, ơ→o, ă→a…) để match cả
 * biến thể gõ không dấu. "đ" không tách được bằng NFD nên replace riêng. */
export function normalizeVi(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
}

const WORDS = new Set(RAW_WORDS.map(normalizeVi));

/** Che 1 token nếu khớp wordlist. Từ ngắn (≤2 sau normalize) chỉ match
 * chính xác; từ dài match anchored (word đứng đầu/cuối token) để bắt
 * biến thể dính liền ("ditmemay", "nguvkl") mà không lôi từ lành chứa
 * word nằm giữa ("admin" không bị "dm" ở biên → không che). */
function maskToken(raw: string): string {
  if (raw.length > MAX_TOKEN) return raw;
  if (/^\p{N}+$/u.test(raw)) return raw; // số
  const t = normalizeVi(raw);
  for (const w of WORDS) {
    if (t === w || (w.length >= 3 && (t.startsWith(w) || t.endsWith(w)))) {
      return "•".repeat(raw.length);
    }
  }
  return raw;
}

function maskSegment(seg: string): string {
  let out = "";
  let tok = "";
  const flush = () => {
    if (tok) {
      out += maskToken(tok);
      tok = "";
    }
  };
  for (const ch of seg) {
    if (TOKEN_RE.test(ch)) tok += ch;
    else {
      flush();
      out += ch;
    }
  }
  flush();
  return out;
}

/** Che từ thô tục trong text — mọi thứ không khớp giữ nguyên format. */
export function maskText(text: string): string {
  if (!text) return text;
  let out = "";
  let last = 0;
  for (const m of text.matchAll(PROTECT_RE)) {
    const at = m.index ?? 0;
    out += maskSegment(text.slice(last, at)) + m[0];
    last = at + m[0].length;
  }
  return out + maskSegment(text.slice(last));
}

/** Message tối thiểu mà selector render cần — giữ helper độc lập với store. */
export interface ContentFilterMessage {
  plaintext: string | null;
  message_type?: string;
  sticker?: unknown;
  game?: unknown;
}

// TODO(W2-K): PinnedBar (ngoài ownership) phải dùng selector này cho pin preview.
// TODO(W2-K): lib/account/export.ts phải áp cùng policy khi export tài khoản child.
/**
 * Selector render-only dùng chung cho bubble/caption/reply/pin/action/preview.
 * Không đụng attachment descriptor hay game payload (đặc biệt `no_contest`),
 * không thay object gốc trong chat store và không ghi plaintext đi đâu cả.
 */
export function maskMessageForDisplay<T extends ContentFilterMessage>(
  msg: T,
  filterOn: boolean,
): T;
export function maskMessageForDisplay<T extends ContentFilterMessage>(
  msg: T | null | undefined,
  filterOn: boolean,
): T | null | undefined;
export function maskMessageForDisplay<T extends ContentFilterMessage>(
  msg: T | null | undefined,
  filterOn: boolean,
): T | null | undefined {
  if (
    !msg ||
    !filterOn ||
    !msg.plaintext ||
    msg.sticker != null ||
    msg.game != null ||
    msg.message_type === "system" ||
    msg.message_type === "call"
  ) {
    return msg;
  }
  return { ...msg, plaintext: maskText(msg.plaintext) } as T;
}

export type ContentFilterQueryResult =
  | { status: "success"; enabled: boolean }
  | { status: "error" };

/** Query lỗi/offline dùng last-known; nếu chưa từng biết thì vẫn là unknown. */
export function resolveContentFilterState(
  lastKnown: boolean | undefined,
  result: ContentFilterQueryResult,
): boolean | null {
  return result.status === "success" ? result.enabled : (lastKnown ?? null);
}

/**
 * Chỉ child mới có thể bị mask. Với child, null = loading/lỗi không có cache
 * → fail-CLOSED. Adult, role khác và role chưa biết tuyệt đối không mask.
 */
export function shouldMaskContent(
  role: string | null | undefined,
  enabled: boolean | null | undefined,
): boolean {
  return role === "child" && enabled !== false;
}

const FILTER_CACHE_PREFIX = "privatechat:content-filter:";
const lastKnownFilter = new Map<string, boolean>();
const filterInflight = new Map<string, Promise<boolean | null>>();

/** Cache chỉ chứa uid → boolean, tuyệt đối không chứa nội dung tin nhắn. */
function readLastKnownFilter(uid: string): boolean | undefined {
  const memory = lastKnownFilter.get(uid);
  if (memory !== undefined) return memory;
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(FILTER_CACHE_PREFIX + uid);
    if (raw !== "0" && raw !== "1") return undefined;
    const enabled = raw === "1";
    lastKnownFilter.set(uid, enabled);
    return enabled;
  } catch {
    return undefined;
  }
}

function writeLastKnownFilter(uid: string, enabled: boolean): void {
  lastKnownFilter.set(uid, enabled);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FILTER_CACHE_PREFIX + uid, enabled ? "1" : "0");
  } catch {
    // Storage bị chặn vẫn còn memory cache cho phiên hiện tại.
  }
}

async function queryContentFilterState(uid: string): Promise<boolean | null> {
  try {
    const controls = await childControlsFor(uid);
    // Không có row = không có parent control (adult) → false, giữ semantics cũ.
    const enabled = controls != null && controls.content_filter_enabled !== false;
    writeLastKnownFilter(uid, enabled);
    return resolveContentFilterState(undefined, { status: "success", enabled });
  } catch {
    // Loader không cache lỗi; last-known vẫn giữ fail-closed cho child.
    return resolveContentFilterState(readLastKnownFilter(uid), {
      status: "error",
    });
  }
}

/**
 * Tri-state setting của uid: true/false = đã biết (kể cả last-known), null =
 * loading/lỗi chưa có cache. Dedupe request để mọi surface dùng chung kết quả.
 */
export function contentFilterEnabledFor(uid: string): Promise<boolean | null> {
  const existing = filterInflight.get(uid);
  if (existing) return existing;
  const request: Promise<boolean | null> = queryContentFilterState(uid).finally(
    () => {
      if (filterInflight.get(uid) === request) filterInflight.delete(uid);
    },
  );
  filterInflight.set(uid, request);
  return request;
}

/** Render policy của user hiện tại: child + setting unknown → mask fail-closed. */
export function useContentFilterEnabled(): boolean {
  const me = useChatStore((s) => s.me);
  const myRole = useChatStore((s) => s.myRole);
  const [res, setRes] = useState<{
    uid: string;
    v: boolean | null;
  } | null>(null);

  useEffect(() => {
    if (!me) return;
    let alive = true;
    // Đọc cache bất đồng bộ để tránh hydration mismatch giữa SSR/localStorage.
    void Promise.resolve().then(() => {
      const cached = readLastKnownFilter(me);
      if (alive && cached !== undefined) setRes({ uid: me, v: cached });
    });
    void contentFilterEnabledFor(me).then((v) => {
      if (alive) setRes({ uid: me, v });
    });
    return () => {
      alive = false;
    };
  }, [me]);

  if (!me) return false;
  const enabled = res?.uid === me ? res.v : null;
  return shouldMaskContent(myRole, enabled);
}
