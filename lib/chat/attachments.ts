// Encrypted attachment pipeline (docs/crypto.md + migration 0003).
//
// Mỗi file = AES-GCM-256 fileKey riêng → ciphertext upload Storage bucket
// "attachments" path {conv_id}/{msg_id}/{rand}. Descriptor {path, fileKey, iv,
// name, size, mime} nằm TRONG message ciphertext → server chỉ thấy blob vô
// nghĩa; ai unwrap được sender key mới đọc được file. Storage RLS (att_*)
// giới hạn member conv + parent-of-member theo segment path đầu tiên.
//
// Forward sang conv khác PHẢI re-encrypt+re-upload dưới path conv mới —
// storage policy gắn với conv_id gốc, member conv đích không tải được.

import {
  base64UrlToBytes,
  bytesToBase64Url,
  randomBytes,
} from "../crypto/encoding";
import type { MessageAttachment } from "../crypto/message";
import { getSupabase } from "../realtime/channels";
import { uid } from "../utils/ids";

export const ATTACH_BUCKET = "attachments";
/** 50MB — khớp file_size_limit của bucket. */
export const MAX_ATTACH_BYTES = 50 * 1024 * 1024;
/** Một tin nhắn có tối đa 8 file / 100MB plaintext sau khi nén. */
export const MAX_ATTACH_FILES = 8;
export const MAX_ATTACH_TOTAL_BYTES = 100 * 1024 * 1024;
/** Chặn canvas/decode ảnh khổng lồ trên thiết bị di động. */
export const MAX_IMAGE_PIXELS = 40_000_000;
/** Voice note tối đa 5 phút; metadata thật được kiểm lại ở VoiceBubble. */
export const MAX_VOICE_DURATION_MS = 5 * 60 * 1000;
/** Plaintext object-URL cache: tối đa 12 file và 96MB, LRU theo bytes. */
export const ATTACHMENT_CACHE_MAX_FILES = 12;
export const ATTACHMENT_CACHE_MAX_BYTES = 96 * 1024 * 1024;

/** Ảnh resize tối đa cạnh dài — ảnh điện thoại 4-8MB → ~200-400KB WebP. */
const IMAGE_MAX_DIM = 1600;
/** Thumb nhúng vào ciphertext (preview mờ tức thì, kiểu WhatsApp). */
const THUMB_DIM = 32;
const THUMB_QUALITY = 0.55;
const AES_GCM_TAG_BYTES = 16;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ATTACH_PATH_RE = new RegExp(
  `^${UUID}/${UUID}/[A-Za-z0-9_-]{1,128}$`,
  "i",
);

interface PreparedImage {
  blob: Blob;
  mime: string;
  name: string;
  /** JPEG nhỏ base64url — nhét vào descriptor (nằm trong ciphertext). */
  thumb: string | null;
}

export interface ObjectUrlCacheEntry {
  url: string;
  bytes: number;
}

/**
 * LRU thuần cho plaintext Blob object URLs. Map giữ thứ tự cũ → mới; mọi
 * overwrite/evict/drop đều revoke đúng một lần. Callback inject được để test
 * không cần browser hay tạo Blob URL thật.
 */
export class ObjectUrlLruCache {
  private readonly entries = new Map<string, ObjectUrlCacheEntry>();
  private bytes = 0;

  constructor(
    private readonly maxBytes: number,
    private readonly maxFiles: number,
    private readonly createUrl: (blob: Blob) => string = (blob) =>
      URL.createObjectURL(blob),
    private readonly revokeUrl: (url: string) => void = (url) =>
      URL.revokeObjectURL(url),
  ) {
    if (maxBytes <= 0 || maxFiles <= 0) {
      throw new Error("invalid_object_url_cache_limits");
    }
  }

  get totalBytes(): number {
    return this.bytes;
  }

  get size(): number {
    return this.entries.size;
  }

  get(path: string): ObjectUrlCacheEntry | undefined {
    const hit = this.entries.get(path);
    if (!hit) return undefined;
    // Refresh recency — Map iteration vẫn là LRU order.
    this.entries.delete(path);
    this.entries.set(path, hit);
    return hit;
  }

  set(path: string, blob: Blob): ObjectUrlCacheEntry {
    if (blob.size > this.maxBytes) {
      throw new Error("object_url_cache_entry_too_large");
    }

    // Tạo URL mới TRƯỚC khi đụng entry cũ: nếu browser throw, cache cũ vẫn
    // nguyên. Overwrite chỉ revoke URL cũ sau khi đã có URL thay thế.
    const next = { url: this.createUrl(blob), bytes: blob.size };
    const old = this.entries.get(path);
    if (old) {
      this.entries.delete(path);
      this.bytes -= old.bytes;
      this.revokeUrl(old.url);
    }
    this.entries.set(path, next);
    this.bytes += next.bytes;
    this.evictOverflow();
    return next;
  }

  drop(path: string): void {
    const old = this.entries.get(path);
    if (!old) return;
    this.entries.delete(path);
    this.bytes -= old.bytes;
    this.revokeUrl(old.url);
  }

  clear(): void {
    for (const entry of this.entries.values()) this.revokeUrl(entry.url);
    this.entries.clear();
    this.bytes = 0;
  }

  private evictOverflow(): void {
    while (this.bytes > this.maxBytes || this.entries.size > this.maxFiles) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.drop(oldest);
    }
  }
}

export function normalizeMime(mime: string): string {
  return mime.split(";", 1)[0].trim().toLowerCase();
}

/**
 * MIME có thể trở thành document/active content khi preview. Không khẳng định
 * một XSS cụ thể: đây là biên phòng thủ, file PDF vẫn được tải xuống bình
 * thường qua nút download (không preview inline).
 */
export function isActivePreviewMime(mime: string): boolean {
  const m = normalizeMime(mime);
  return (
    m === "image/svg+xml" ||
    m === "text/html" ||
    m === "application/xhtml+xml" ||
    m === "text/xml" ||
    m === "application/xml" ||
    m === "text/javascript" ||
    m === "application/javascript" ||
    m === "application/ecmascript" ||
    m === "text/ecmascript" ||
    m.endsWith("+xml")
  );
}

export function isValidAttachmentPath(path: unknown): path is string {
  return (
    typeof path === "string" && path.length <= 384 && ATTACH_PATH_RE.test(path)
  );
}

export function validateImageDimensions(width: number, height: number): void {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    throw new Error("Ảnh vượt giới hạn 40 megapixel");
  }
}

function validateBase64Lengths(fileKey: unknown, iv: unknown): void {
  if (typeof fileKey !== "string" || typeof iv !== "string") {
    throw new Error("Attachment thiếu khoá giải mã");
  }
  try {
    if (
      base64UrlToBytes(fileKey).byteLength !== 32 ||
      base64UrlToBytes(iv).byteLength !== 12
    ) {
      throw new Error("Attachment có khoá/IV không hợp lệ");
    }
  } catch {
    throw new Error("Attachment có khoá/IV không hợp lệ");
  }
}

/** Validate descriptor từ message plaintext trước network/decrypt/DOM. */
export function validateAttachmentDescriptor(
  att: unknown,
): asserts att is MessageAttachment {
  if (!att || typeof att !== "object") {
    throw new Error("Attachment descriptor không hợp lệ");
  }
  const a = att as Partial<MessageAttachment>;
  if (!isValidAttachmentPath(a.path)) {
    throw new Error("Đường dẫn attachment không hợp lệ");
  }
  validateBase64Lengths(a.fileKey, a.iv);
  if (
    typeof a.name !== "string" ||
    a.name.length === 0 ||
    a.name.length > 255 ||
    a.name.includes("\0")
  ) {
    throw new Error("Tên attachment không hợp lệ");
  }
  if (
    typeof a.size !== "number" ||
    !Number.isSafeInteger(a.size) ||
    a.size < 0 ||
    a.size > MAX_ATTACH_BYTES
  ) {
    throw new Error("Tệp vượt quá 50MB");
  }
  if (typeof a.mime !== "string" || a.mime.length > 128) {
    throw new Error("MIME attachment không hợp lệ");
  }
  if (isActivePreviewMime(a.mime)) {
    throw new Error("Định dạng active/SVG không được preview");
  }
  if (
    a.duration_ms !== undefined &&
    (typeof a.duration_ms !== "number" ||
      !Number.isSafeInteger(a.duration_ms) ||
      a.duration_ms < 0 ||
      a.duration_ms > MAX_VOICE_DURATION_MS)
  ) {
    throw new Error("Tin nhắn thoại vượt quá 5 phút");
  }
  if (
    a.thumb !== undefined &&
    (typeof a.thumb !== "string" || a.thumb.length > 8192)
  ) {
    throw new Error("Ảnh thumbnail không hợp lệ");
  }
}

/** Cap cả số file và tổng plaintext bytes của một batch/message. */
export function validateAttachmentBatch(
  atts: unknown,
): asserts atts is MessageAttachment[] {
  if (!Array.isArray(atts) || atts.length === 0 || atts.length > MAX_ATTACH_FILES) {
    throw new Error(`Mỗi lần gửi tối đa ${MAX_ATTACH_FILES} tệp`);
  }
  let total = 0;
  for (const att of atts) {
    validateAttachmentDescriptor(att);
    total += att.size;
    if (total > MAX_ATTACH_TOTAL_BYTES) {
      throw new Error("Tổng tệp trong một tin nhắn vượt quá 100MB");
    }
  }
}

const validatedImageBlobs = new WeakSet<Blob>();

/** Decode có giới hạn pixel; temp URL fallback luôn được revoke. */
export async function assertImagePixels(blob: Blob): Promise<void> {
  if (!normalizeMime(blob.type).startsWith("image/")) return;
  if (isActivePreviewMime(blob.type)) {
    throw new Error("Định dạng active/SVG không được preview");
  }
  if (validatedImageBlobs.has(blob)) return;

  if (typeof createImageBitmap !== "undefined") {
    try {
      const bmp = await createImageBitmap(blob);
      try {
        validateImageDimensions(bmp.width, bmp.height);
      } finally {
        bmp.close();
      }
      validatedImageBlobs.add(blob);
      return;
    } catch {
      // Một số browser decode được bằng <img> nhưng không createImageBitmap.
    }
  }

  if (typeof document !== "undefined" && typeof Image !== "undefined") {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("image_decode_failed"));
        img.src = url;
      });
      validateImageDimensions(img.naturalWidth, img.naturalHeight);
      validatedImageBlobs.add(blob);
      return;
    } catch {
      throw new Error("Ảnh không hợp lệ hoặc vượt 40 megapixel");
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  // Non-browser crypto/export callers giữ behavior cũ; mọi preview browser
  // đều có createImageBitmap hoặc <img> và đi qua kiểm tra phía trên.
}

function validateOutgoingBlob(blob: Blob, mime: string): void {
  if (!Number.isSafeInteger(blob.size) || blob.size < 0) {
    throw new Error("Kích thước tệp không hợp lệ");
  }
  if (blob.size > MAX_ATTACH_BYTES) throw new Error("Tệp vượt quá 50MB");
  if (isActivePreviewMime(mime || blob.type)) {
    throw new Error("Định dạng active/SVG không được gửi để preview");
  }
}

/**
 * Nén ảnh trước khi encrypt: canvas resize ≤1600px → WebP q0.8 + thumb 32px.
 * Skip (trả null) cho GIF/SVG, môi trường thiếu canvas/decode hoặc lỗi nén →
 * encryptAndUpload vẫn kiểm tra MIME/size/pixel trước khi gửi blob gốc.
 */
export async function prepareImage(
  blob: Blob,
  name: string,
): Promise<PreparedImage | null> {
  const mime = blob.type;
  validateOutgoingBlob(blob, mime);
  if (
    !mime.startsWith("image/") ||
    mime === "image/gif" ||
    typeof createImageBitmap === "undefined" ||
    typeof document === "undefined"
  ) {
    return null;
  }
  try {
    const bmp = await createImageBitmap(blob);
    try {
      validateImageDimensions(bmp.width, bmp.height);
      const scale = Math.min(
        1,
        IMAGE_MAX_DIM / Math.max(bmp.width, bmp.height),
      );
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(bmp, 0, 0, w, h);

      const compressed = await new Promise<Blob | null>((res) =>
        canvas.toBlob((b) => res(b), "image/webp", 0.8),
      );

      // Thumb — cạnh dài THUMB_DIM, JPEG q~0.5 → ~1-2KB base64.
      const tc = document.createElement("canvas");
      const tScale = THUMB_DIM / Math.max(bmp.width, bmp.height);
      tc.width = Math.max(1, Math.round(bmp.width * tScale));
      tc.height = Math.max(1, Math.round(bmp.height * tScale));
      const tctx = tc.getContext("2d");
      let thumb: string | null = null;
      if (tctx) {
        tctx.drawImage(bmp, 0, 0, tc.width, tc.height);
        const tb = await new Promise<Blob | null>((res) =>
          tc.toBlob((b) => res(b), "image/jpeg", THUMB_QUALITY),
        );
        if (tb) thumb = bytesToBase64Url(new Uint8Array(await tb.arrayBuffer()));
      }

      // Nén fail/không nhẹ hơn (ảnh đã nhỏ) → giữ nguyên blob gốc + thumb.
      if (!compressed || compressed.size >= blob.size) {
        return { blob, mime, name, thumb };
      }
      return {
        blob: compressed,
        mime: "image/webp",
        name: name.replace(/\.\w+$/, "") + ".webp",
        thumb,
      };
    } finally {
      bmp.close();
    }
  } catch {
    return null;
  }
}

/** Encrypt blob bằng fileKey mới → upload → trả descriptor cho payload.
 *  Caller chạy prepareImage() trước để nén ảnh + lấy thumb — hàm này chỉ
 *  encrypt đúng blob được đưa (cache local phải khớp ciphertext). */
export async function encryptAndUpload(
  convId: string,
  msgId: string,
  blob: Blob,
  name: string,
  mime: string,
  thumb?: string,
): Promise<MessageAttachment> {
  validateOutgoingBlob(blob, mime);
  if (normalizeMime(mime || blob.type).startsWith("image/")) {
    await assertImagePixels(blob);
  }
  if (!name || name.length > 255 || name.includes("\0")) {
    throw new Error("Tên attachment không hợp lệ");
  }
  const fileKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    fileKey,
    await blob.arrayBuffer(),
  );
  const path = `${convId}/${msgId}/${uid()}`;
  if (!isValidAttachmentPath(path)) throw new Error("invalid_attachment_path");
  const { error } = await getSupabase()
    .storage.from(ATTACH_BUCKET)
    .upload(path, ct, {
      contentType: "application/octet-stream",
      upsert: false,
    });
  if (error) throw error;
  const rawKey = await crypto.subtle.exportKey("raw", fileKey);
  return {
    path,
    fileKey: bytesToBase64Url(rawKey),
    iv: bytesToBase64Url(iv),
    name,
    size: blob.size,
    mime,
    thumb,
  };
}

/** Xoá objects trên storage — recall tin nhắn / dọn dẹp. Best-effort:
 *  RLS att_delete giới hạn member/parent-of-member của conv trong path. */
export async function deleteAttachmentObjects(paths: string[]): Promise<void> {
  if (!paths.length) return;
  try {
    await getSupabase().storage.from(ATTACH_BUCKET).remove(paths);
  } catch {
    /* offline/permission — object mồ côi, cron dọn sau */
  }
}

function cancelledError(): Error {
  const error = new Error("attachment_dropped");
  error.name = "AbortError";
  return error;
}

/** Download ciphertext → validate size → decrypt → validate plaintext Blob. */
export async function decryptAttachment(
  att: MessageAttachment,
  signal?: AbortSignal,
): Promise<Blob> {
  validateAttachmentDescriptor(att);
  if (signal?.aborted) throw cancelledError();
  const { data, error } = await getSupabase()
    .storage.from(ATTACH_BUCKET)
    .download(att.path, {}, { signal });
  if (error) throw error;
  if (!data) throw new Error("Attachment trống");
  // AES-GCM ciphertext = plaintext + 128-bit tag. Kiểm tra trước arrayBuffer
  // để descriptor nói sai không gây thêm một bản copy bộ nhớ lớn.
  if (data.size !== att.size + AES_GCM_TAG_BYTES) {
    throw new Error("Kích thước ciphertext attachment không khớp");
  }
  if (signal?.aborted) throw cancelledError();
  const key = await crypto.subtle.importKey(
    "raw",
    base64UrlToBytes(att.fileKey) as BufferSource,
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64UrlToBytes(att.iv) as BufferSource },
    key,
    await data.arrayBuffer(),
  );
  if (signal?.aborted) throw cancelledError();
  if (pt.byteLength !== att.size) {
    throw new Error("Kích thước plaintext attachment không khớp");
  }
  const blob = new Blob([pt], {
    type: att.mime || "application/octet-stream",
  });
  if (normalizeMime(blob.type).startsWith("image/")) {
    await assertImagePixels(blob);
  }
  return blob;
}

// ── Plaintext object URL cache + in-flight dedupe ─────────────────────────────

const objectUrls = new ObjectUrlLruCache(
  ATTACHMENT_CACHE_MAX_BYTES,
  ATTACHMENT_CACHE_MAX_FILES,
);

interface InFlightAttachment {
  promise: Promise<string>;
  controller: AbortController;
  fingerprint: string;
  epoch: number;
  cancelled: boolean;
}

const inFlight = new Map<string, InFlightAttachment>();
let attachmentEpoch = 0;

function fingerprint(att: MessageAttachment): string {
  return `${att.fileKey}:${att.iv}:${att.size}:${att.mime}`;
}

function cancelInFlight(path: string): void {
  const pending = inFlight.get(path);
  if (!pending) return;
  pending.cancelled = true;
  pending.controller.abort();
  inFlight.delete(path);
}

/** Cache blob local theo storage path — sender vừa upload xong, không cần
 *  download lại để xem/nghe chính file mình gửi. Overwrite vô hiệu request cũ
 *  và revoke URL cũ chỉ sau khi tạo được URL mới. */
export function cacheAttachmentBlob(path: string, blob: Blob): void {
  if (!isValidAttachmentPath(path)) throw new Error("invalid_attachment_path");
  validateOutgoingBlob(blob, blob.type);
  cancelInFlight(path);
  objectUrls.set(path, blob);
}

export function attachmentUrl(att: MessageAttachment): Promise<string> {
  try {
    validateAttachmentDescriptor(att);
  } catch (error) {
    return Promise.reject(error);
  }

  const hit = objectUrls.get(att.path);
  if (hit) {
    if (hit.bytes !== att.size) {
      objectUrls.drop(att.path);
      return Promise.reject(new Error("Kích thước attachment cache không khớp"));
    }
    return Promise.resolve(hit.url);
  }

  const pending = inFlight.get(att.path);
  if (pending) {
    if (pending.fingerprint !== fingerprint(att)) {
      return Promise.reject(new Error("Attachment descriptor đã thay đổi"));
    }
    return pending.promise;
  }

  const controller = new AbortController();
  const epoch = attachmentEpoch;
  const entry = {
    controller,
    fingerprint: fingerprint(att),
    epoch,
    cancelled: false,
  } as InFlightAttachment;

  entry.promise = (async () => {
    const blob = await decryptAttachment(att, controller.signal);
    // drop/logout hoặc overwrite có thể xảy ra trong lúc await: KHÔNG tạo URL
    // và không ghi plaintext trở lại cache sau generation cũ.
    if (entry.cancelled || entry.epoch !== attachmentEpoch) {
      throw cancelledError();
    }
    return objectUrls.set(att.path, blob).url;
  })();
  inFlight.set(att.path, entry);
  const settle = () => {
    if (inFlight.get(att.path) === entry) inFlight.delete(att.path);
  };
  void entry.promise.then(settle, settle);
  return entry.promise;
}

/** Lock/logout: revoke mọi URL, abort request và ngăn async resurrection. */
export function dropAttachmentUrls(): void {
  attachmentEpoch += 1;
  for (const pending of inFlight.values()) {
    pending.cancelled = true;
    pending.controller.abort();
  }
  inFlight.clear();
  objectUrls.clear();
}
