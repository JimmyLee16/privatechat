import assert from "node:assert/strict";
import {
  isActivePreviewMime,
  isValidAttachmentPath,
  MAX_ATTACH_BYTES,
  MAX_ATTACH_FILES,
  MAX_IMAGE_PIXELS,
  MAX_VOICE_DURATION_MS,
  ObjectUrlLruCache,
  validateAttachmentBatch,
  validateAttachmentDescriptor,
  validateImageDimensions,
} from "../../lib/chat/attachments";
import type { MessageAttachment } from "../../lib/crypto/message";

let checks = 0;
function check(name: string, run: () => void): void {
  run();
  checks += 1;
  console.log(`ok ${checks} — ${name}`);
}

const CONV = "11111111-1111-4111-8111-111111111111";
const MSG = "22222222-2222-4222-8222-222222222222";
const KEY = Buffer.alloc(32, 7).toString("base64url");
const IV = Buffer.alloc(12, 9).toString("base64url");

function att(index = 0, size = 128, mime = "image/jpeg"): MessageAttachment {
  return {
    path: `${CONV}/${MSG}/file-${index}`,
    fileKey: KEY,
    iv: IV,
    name: `file-${index}.bin`,
    size,
    mime,
  };
}

// ── Pure object-URL LRU ───────────────────────────────────────────────────────

check("byte LRU evicts oldest and revokes exactly once", () => {
  const revoked: string[] = [];
  let id = 0;
  const cache = new ObjectUrlLruCache(
    8,
    10,
    () => `blob:test-${++id}`,
    (url) => revoked.push(url),
  );
  cache.set("a", new Blob([new Uint8Array(2)]));
  cache.set("b", new Blob([new Uint8Array(3)]));
  assert.equal(cache.totalBytes, 5);
  assert.equal(cache.get("a")?.url, "blob:test-1"); // a mới hơn b
  cache.set("c", new Blob([new Uint8Array(4)])); // 2 + 4 = 6, b bị evict
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.totalBytes, 6);
  assert.deepEqual(revoked, ["blob:test-2"]);
});

check("file-count LRU is independent from byte cap", () => {
  const revoked: string[] = [];
  let id = 0;
  const cache = new ObjectUrlLruCache(
    100,
    2,
    () => `blob:count-${++id}`,
    (url) => revoked.push(url),
  );
  cache.set("a", new Blob([new Uint8Array(2)]));
  cache.set("b", new Blob([new Uint8Array(3)]));
  cache.set("c", new Blob([new Uint8Array(4)]));
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.size, 2);
  assert.equal(cache.totalBytes, 7);
  assert.deepEqual(revoked, ["blob:count-1"]);
});

check("concurrent-style overwrite revokes old URL only after replacement", () => {
  const events: string[] = [];
  let id = 0;
  const cache = new ObjectUrlLruCache(
    100,
    4,
    () => {
      const url = `blob:replace-${++id}`;
      events.push(`create:${url}`);
      return url;
    },
    (url) => events.push(`revoke:${url}`),
  );
  cache.set("same", new Blob([new Uint8Array(3)]));
  cache.set("same", new Blob([new Uint8Array(1)]));
  assert.deepEqual(events, [
    "create:blob:replace-1",
    "create:blob:replace-2",
    "revoke:blob:replace-1",
  ]);
  assert.equal(cache.totalBytes, 1);
  cache.drop("missing");
  cache.clear();
  assert.deepEqual(events.slice(-1), ["revoke:blob:replace-2"]);
  assert.equal(cache.totalBytes, 0);
  assert.equal(cache.size, 0);
});

check("oversize cache entry is rejected without touching old entry", () => {
  let created = 0;
  const cache = new ObjectUrlLruCache(4, 2, () => `blob:${++created}`);
  cache.set("old", new Blob([new Uint8Array(4)]));
  assert.throws(() => cache.set("new", new Blob([new Uint8Array(5)])));
  assert.equal(created, 1);
  assert.equal(cache.get("old")?.bytes, 4);
});

// ── Descriptor / active MIME / limits ────────────────────────────────────────

check("valid descriptor and batch pass", () => {
  const value = att();
  validateAttachmentDescriptor(value);
  validateAttachmentBatch([value]);
});

check("avatar/non-canonical paths never enter attachment pipeline", () => {
  const avatarPath = `avatars/${CONV}/1.jpg`;
  assert.equal(isValidAttachmentPath(avatarPath), false);
  assert.throws(() =>
    validateAttachmentDescriptor({ ...att(), path: avatarPath }),
  );
});

check("size must be a safe integer within 50MiB", () => {
  assert.doesNotThrow(() => validateAttachmentDescriptor(att(0, MAX_ATTACH_BYTES)));
  assert.throws(() => validateAttachmentDescriptor(att(0, MAX_ATTACH_BYTES + 1)));
  assert.throws(() => validateAttachmentDescriptor(att(0, -1)));
  assert.throws(() => validateAttachmentDescriptor(att(0, Number.NaN)));
});

check("AES-256 key and 96-bit IV lengths are enforced", () => {
  assert.throws(() => validateAttachmentDescriptor({ ...att(), fileKey: "AA" }));
  assert.throws(() => validateAttachmentDescriptor({ ...att(), iv: KEY }));
});

check("SVG/HTML/XML/script active MIME are rejected defensively", () => {
  for (const mime of [
    "image/svg+xml",
    "text/html; charset=utf-8",
    "application/xhtml+xml",
    "application/xml",
    "text/javascript",
  ]) {
    assert.equal(isActivePreviewMime(mime), true);
    assert.throws(() => validateAttachmentDescriptor(att(0, 10, mime)));
  }
  assert.equal(isActivePreviewMime("application/pdf"), false);
  assert.doesNotThrow(() =>
    validateAttachmentDescriptor(att(0, 10, "application/pdf")),
  );
});

check("batch rejects more than 8 files", () => {
  const values = Array.from({ length: MAX_ATTACH_FILES + 1 }, (_, i) => att(i));
  assert.throws(() => validateAttachmentBatch(values));
});

check("batch rejects total plaintext over 100MiB", () => {
  const values = [
    att(1, MAX_ATTACH_BYTES),
    att(2, MAX_ATTACH_BYTES),
    att(3, 1),
  ];
  assert.throws(() => validateAttachmentBatch(values));
});

check("voice duration cap accepts 5 minutes and rejects above", () => {
  validateAttachmentDescriptor({
    ...att(0, 100, "audio/webm"),
    duration_ms: MAX_VOICE_DURATION_MS,
  });
  assert.throws(() =>
    validateAttachmentDescriptor({
      ...att(0, 100, "audio/webm"),
      duration_ms: MAX_VOICE_DURATION_MS + 1,
    }),
  );
  assert.throws(() =>
    validateAttachmentDescriptor({
      ...att(0, 100, "audio/webm"),
      duration_ms: Number.POSITIVE_INFINITY,
    }),
  );
});

check("image pixel cap accepts 40MP and rejects larger/invalid dimensions", () => {
  validateImageDimensions(8000, 5000);
  assert.equal(8000 * 5000, MAX_IMAGE_PIXELS);
  assert.throws(() => validateImageDimensions(8001, 5000));
  assert.throws(() => validateImageDimensions(0, 100));
});

console.log(`\nw1e2-media: ${checks} checks passed`);
