// File encryption: random AES-256 fileKey per attachment → ciphertext blob →
// storage bucket "attachments". fileKey + iv nằm TRONG message ciphertext
// (sender-key scope) — KHÔNG lưu riêng, ai unwrap được sender key đọc được file.
// Compress ảnh (≤1600px WebP q0.8) là việc của UI layer trước khi gọi encryptFile.
// (docs/crypto.md §File encryption)

import {
  base64UrlToBytes,
  bytesToBase64Url,
  randomBytes,
} from "./encoding";
import type { MessageAttachment } from "./message";

export interface EncryptedFile {
  /** bytes đã encrypt — upload lên bucket attachments như Blob. */
  ciphertext: Uint8Array;
  /** raw AES-256 key 32B — nhét vào message payload (base64url). */
  fileKey: Uint8Array;
  /** 12B IV — nhét vào message payload (base64url). */
  iv: Uint8Array;
}

/** Encrypt Blob/bytes bằng fileKey random mới. */
export async function encryptFile(
  data: Blob | ArrayBuffer | Uint8Array,
): Promise<EncryptedFile> {
  const bytes =
    data instanceof Blob
      ? new Uint8Array(await data.arrayBuffer())
      : data instanceof Uint8Array
        ? data
        : new Uint8Array(data);
  const fileKey = randomBytes(32);
  const iv = randomBytes(12);
  const key = await crypto.subtle.importKey(
    "raw",
    fileKey as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    bytes as BufferSource,
  );
  return { ciphertext: new Uint8Array(ct), fileKey, iv };
}

/** Decrypt file bytes → plaintext bytes (caller bọc Blob + blob URL). */
export async function decryptFile(
  fileKey: Uint8Array | string,
  iv: Uint8Array | string,
  ciphertext: ArrayBuffer | Uint8Array,
): Promise<Uint8Array> {
  const keyBytes =
    typeof fileKey === "string" ? base64UrlToBytes(fileKey) : fileKey;
  const ivBytes = typeof iv === "string" ? base64UrlToBytes(iv) : iv;
  const ct =
    ciphertext instanceof Uint8Array ? ciphertext : new Uint8Array(ciphertext);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: ivBytes as BufferSource },
    key,
    ct as BufferSource,
  );
  return new Uint8Array(pt);
}

/** Random storage path segment — full path do caller ghép: {conv}/{msg}/{rand}. */
export function randomFilePathSegment(ext = "bin"): string {
  return `${bytesToBase64Url(randomBytes(12))}.${ext}`;
}

/** Ghép attachment descriptor (base64url fields) để nhét vào message payload. */
export function buildAttachmentMeta(args: {
  path: string;
  fileKey: Uint8Array;
  iv: Uint8Array;
  name: string;
  size: number;
  mime: string;
}): MessageAttachment {
  return {
    path: args.path,
    fileKey: bytesToBase64Url(args.fileKey),
    iv: bytesToBase64Url(args.iv),
    name: args.name,
    size: args.size,
    mime: args.mime,
  };
}

/** Tiện ích: decrypt thẳng từ MessageAttachment + ciphertext đã download. */
export async function decryptAttachment(
  att: MessageAttachment,
  ciphertext: ArrayBuffer | Uint8Array,
): Promise<{ bytes: Uint8Array; blob: Blob }> {
  const bytes = await decryptFile(att.fileKey, att.iv, ciphertext);
  return { bytes, blob: new Blob([bytes as BlobPart], { type: att.mime }) };
}
