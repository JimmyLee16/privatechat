// Encoding helpers — shared giữa mọi crypto module.
// Quy ước wire format:
//   - JSON/API/DB-transport payloads  → base64url (không padding)
//   - Postgres `bytea` columns (PostgREST) → "\x<hex>" string
//   - WebCrypto                        → Uint8Array / ArrayBuffer

const te = new TextEncoder();
const td = new TextDecoder();

export function utf8ToBytes(s: string): Uint8Array<ArrayBuffer> {
  return te.encode(s);
}

export function bytesToUtf8(b: ArrayBuffer | Uint8Array): string {
  return td.decode(b instanceof Uint8Array ? b : new Uint8Array(b));
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(n));
}

// ---------- base64 (standard) ----------

export function bytesToBase64(b: ArrayBuffer | Uint8Array): string {
  const bytes = b instanceof Uint8Array ? b : new Uint8Array(b);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function base64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- base64url ----------

export function bytesToBase64Url(b: ArrayBuffer | Uint8Array): string {
  return bytesToBase64(b)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function base64UrlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  return base64ToBytes(padded);
}

// ---------- hex ----------

export function bytesToHex(b: ArrayBuffer | Uint8Array): string {
  const bytes = b instanceof Uint8Array ? b : new Uint8Array(b);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.startsWith("\\x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error("hex string length lẻ");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// ---------- Postgres bytea ----------

/** bytea column → bytes. PostgREST trả bytea dạng "\x<hex>". */
export function pgByteaToBytes(v: string): Uint8Array<ArrayBuffer> {
  if (!v.startsWith("\\x")) throw new Error("bytea value thiếu prefix \\x");
  return hexToBytes(v.slice(2));
}

/** bytes → literal để insert vào bytea column qua PostgREST. */
export function bytesToPgBytea(b: ArrayBuffer | Uint8Array): string {
  return "\\x" + bytesToHex(b);
}

// ---------- normalize ----------

/**
 * Chấp nhận mọi representation hay gặp trong codebase:
 * Uint8Array | ArrayBuffer | base64 | base64url | "\x<hex>" (bytea).
 */
export function toBytes(v: ArrayBuffer | Uint8Array | string): Uint8Array<ArrayBuffer> {
  if (v instanceof Uint8Array) return new Uint8Array(v); // copy → ArrayBuffer-backed
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (v.startsWith("\\x")) return pgByteaToBytes(v);
  return base64UrlToBytes(v); // base64url ⊃ base64 khi không có +/=
}

// ---------- JSON canonical (cho HMAC signaling) ----------

/** Stable stringify — sort keys đệ quy để 2 peer serialize giống nhau. */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(sortDeep(v));
}

function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return Object.keys(o)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        acc[k] = sortDeep(o[k]);
        return acc;
      }, {});
  }
  return v;
}
