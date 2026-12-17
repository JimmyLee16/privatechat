// Avatar ảnh — profile metadata (Wave 4 / D7).
//
// Avatar là metadata hồ sơ plaintext trong bucket PRIVATE, path lưu ở
// profiles.avatar_url (KHÔNG nằm trong E2E message). Plaintext avatar chỉ tồn
// tại ở object URLs trong RAM; service worker NetworkOnly, không đưa avatar
// vào Cache Storage `pc-attachment-blobs` vốn chỉ dành cho ciphertext.

import { getSupabase } from "@/lib/realtime/channels";
import {
  assertImagePixels,
  isActivePreviewMime,
  ObjectUrlLruCache,
  validateImageDimensions,
} from "@/lib/chat/attachments";

/** Bucket storage duy nhất hiện có (0003) — private, cap 50MB. */
export const AVATAR_BUCKET = "attachments";
/** Cạnh dài tối đa sau resize — đủ nét cho avatar ≤96px. */
const AVATAR_MAX_DIM = 512;
const AVATAR_JPEG_QUALITY = 0.85;
export const MAX_AVATAR_SOURCE_BYTES = 10 * 1024 * 1024;
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const AVATAR_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const AVATAR_CACHE_MAX_FILES = 64;
const AVATAR_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AVATAR_PATH_RE =
  /^avatars\/[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,160}$/i;

function isAvatarPath(path: unknown, userId?: string): path is string {
  if (
    typeof path !== "string" ||
    path.length > 256 ||
    path.includes("..") ||
    path.includes("\\") ||
    !AVATAR_PATH_RE.test(path)
  ) {
    return false;
  }
  return userId ? path.startsWith(`avatars/${userId}/`) : true;
}

export function isSafeAvatarPath(path: unknown, userId?: string): path is string {
  return isAvatarPath(path, userId);
}

// ── Chọn ảnh ─────────────────────────────────────────────────────────────────

/** Mở file picker (hidden input) → File hoặc null khi huỷ. SVG/active MIME
 *  không nằm trong accept và vẫn được validate lại ở processAvatar. */
export async function pickAvatarImage(): Promise<File | null> {
  if (typeof document === "undefined") return null;
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = Array.from(AVATAR_MIMES).join(",");
    input.style.display = "none";
    const finish = (file: File | null) => {
      input.removeEventListener("change", onChange);
      input.removeEventListener("cancel", onCancel);
      input.remove();
      resolve(file);
    };
    const onChange = () => finish(input.files?.[0] ?? null);
    const onCancel = () => finish(null);
    input.addEventListener("change", onChange);
    input.addEventListener("cancel", onCancel);
    document.body.appendChild(input);
    input.click();
  });
}

// ── Resize ───────────────────────────────────────────────────────────────────

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

/** Decode ảnh: createImageBitmap nếu có, fallback <img> + objectURL. */
async function decodeImage(file: File): Promise<DecodedImage | null> {
  if (typeof createImageBitmap !== "undefined") {
    try {
      const bmp = await createImageBitmap(file);
      return {
        source: bmp,
        width: bmp.width,
        height: bmp.height,
        release: () => bmp.close(),
      };
    } catch {
      /* fall through <img> */
    }
  }
  if (typeof document === "undefined") return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error("decode"));
      img.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("decode");
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** Validate source → resize ≤512px → JPEG q0.85. Decode fail là reject, không
 *  upload nguyên file SVG/ảnh hỏng dưới content-type JPEG giả. GIF được lấy
 *  frame đầu (avatar tĩnh), giữ UX chọn ảnh quen thuộc. */
export async function processAvatar(file: File): Promise<Blob> {
  const mime = file.type.toLowerCase();
  if (file.size > MAX_AVATAR_SOURCE_BYTES) {
    throw new Error("Ảnh đại diện gốc vượt quá 10MB");
  }
  if (!AVATAR_MIMES.has(mime) || isActivePreviewMime(mime)) {
    throw new Error("Chỉ nhận ảnh JPEG, PNG, WebP, GIF hoặc AVIF");
  }
  const src = await decodeImage(file);
  if (!src) throw new Error("Không đọc được ảnh đại diện");

  let canvas: HTMLCanvasElement;
  try {
    validateImageDimensions(src.width, src.height);
    const scale = Math.min(1, AVATAR_MAX_DIM / Math.max(src.width, src.height));
    const w = Math.max(1, Math.round(src.width * scale));
    const h = Math.max(1, Math.round(src.height * scale));
    canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Thiết bị không xử lý được ảnh");
    ctx.drawImage(src.source, 0, 0, w, h);
  } finally {
    src.release();
  }

  const out = await new Promise<Blob | null>((res) =>
    canvas.toBlob((b) => res(b), "image/jpeg", AVATAR_JPEG_QUALITY),
  );
  if (!out || out.size > MAX_AVATAR_BYTES) {
    throw new Error("Không nén được ảnh đại diện xuống 2MB");
  }
  return out;
}

// ── Upload / lưu path / xoá object ────────────────────────────────────────────

/** Upload JPEG đã resize (upsert false), trả path để lưu profiles.avatar_url. */
export async function uploadAvatar(userId: string, blob: Blob): Promise<string> {
  if (!UUID_RE.test(userId)) throw new Error("User id không hợp lệ");
  if (blob.type !== "image/jpeg" || blob.size > MAX_AVATAR_BYTES) {
    throw new Error("Avatar phải là JPEG đã xử lý và không quá 2MB");
  }
  await assertImagePixels(blob);
  const path = `avatars/${userId}/${Date.now()}-${crypto.randomUUID()}.jpg`;
  const { error } = await getSupabase()
    .storage.from(AVATAR_BUCKET)
    .upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(`Không upload được ảnh đại diện: ${error.message}`);
  try {
    cacheAvatarObject(path, blob);
  } catch {
    // URL preview là optimization; upload thành công không bị rollback chỉ vì
    // browser không tạo được object URL.
  }
  return path;
}

/** Lưu / xoá path ảnh trong profiles.avatar_url (RLS profiles_update: self). */
export async function saveAvatarUrl(
  userId: string,
  path: string | null,
): Promise<void> {
  const { error } = await getSupabase()
    .from("profiles")
    .update({ avatar_url: path })
    .eq("id", userId);
  if (error) throw new Error(`Không lưu được ảnh đại diện: ${error.message}`);
}

/** Best-effort xoá object cũ SAU khi profile đã trỏ sang path mới/null. Chỉ
 *  chủ sở hữu prefix avatars/{uid}/ mới được phép gọi; lỗi Storage được nuốt
 *  để không làm hỏng UX, phần dọn orphan tiếp theo thuộc lifecycle server. */
export async function removeAvatarObject(
  userId: string,
  path: string,
): Promise<void> {
  if (!UUID_RE.test(userId) || !isAvatarPath(path, userId)) return;
  dropAvatarObjectUrl(path);
  try {
    await getSupabase().storage.from(AVATAR_BUCKET).remove([path]);
  } catch {
    /* offline/RLS — best effort, object có thể dọn bằng lifecycle sau */
  }
}

// ── Tải về hiển thị: LRU RAM + in-flight dedupe + generation guard ─────────────

const objectUrls = new ObjectUrlLruCache(
  AVATAR_CACHE_MAX_BYTES,
  AVATAR_CACHE_MAX_FILES,
);

interface InFlightAvatar {
  promise: Promise<string | null>;
  controller: AbortController;
  epoch: number;
  cancelled: boolean;
}

const inFlight = new Map<string, InFlightAvatar>();
let avatarEpoch = 0;

function cancelInFlight(path: string): void {
  const pending = inFlight.get(path);
  if (!pending) return;
  pending.cancelled = true;
  pending.controller.abort();
  inFlight.delete(path);
}

function dropAvatarObjectUrl(path: string): void {
  cancelInFlight(path);
  objectUrls.drop(path);
}

function cacheAvatarObject(path: string, blob: Blob): void {
  if (!isAvatarPath(path)) throw new Error("invalid_avatar_path");
  cancelInFlight(path);
  objectUrls.set(path, blob);
}

/** Download NetworkOnly/no-store → objectURL (LRU theo path). Null khi lỗi,
 *  bị drop, RLS chặn, MIME active hoặc kích thước/pixel vượt giới hạn. */
export function fetchAvatarObjectUrl(path: string): Promise<string | null> {
  if (!isAvatarPath(path)) return Promise.resolve(null);
  const hit = objectUrls.get(path);
  if (hit) return Promise.resolve(hit.url);
  const pending = inFlight.get(path);
  if (pending) return pending.promise;

  const controller = new AbortController();
  const entry = {
    controller,
    epoch: avatarEpoch,
    cancelled: false,
  } as InFlightAvatar;
  entry.promise = (async () => {
    try {
      const { data, error } = await getSupabase()
        .storage.from(AVATAR_BUCKET)
        .download(path, {}, { cache: "no-store", signal: controller.signal });
      if (error || !data) return null;
      if (entry.cancelled || entry.epoch !== avatarEpoch) return null;
      if (
        data.size > MAX_AVATAR_BYTES ||
        !AVATAR_MIMES.has(data.type.toLowerCase()) ||
        isActivePreviewMime(data.type)
      ) {
        return null;
      }
      await assertImagePixels(data);
      if (entry.cancelled || entry.epoch !== avatarEpoch) return null;
      return objectUrls.set(path, data).url;
    } catch {
      return null;
    }
  })();
  inFlight.set(path, entry);
  const settle = () => {
    if (inFlight.get(path) === entry) inFlight.delete(path);
  };
  void entry.promise.then(settle, settle);
  return entry.promise;
}

/** Logout/delete/lock purge API: abort tải đang chạy, revoke toàn bộ avatar
 *  object URLs và ngăn completion cũ tái tạo cache sau purge. */
export function dropAvatarObjectUrls(): void {
  avatarEpoch += 1;
  for (const pending of inFlight.values()) {
    pending.cancelled = true;
    pending.controller.abort();
  }
  inFlight.clear();
  objectUrls.clear();
}
