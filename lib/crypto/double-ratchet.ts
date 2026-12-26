// Double Ratchet core — M2-PR4, RFC 003 §8.
// Pure crypto state machine: root ratchet, symmetric chain ratchet, skipped
// message keys bounded cache, full DH-ratchet ping-pong mirror Signal.
// Không có IO/persistence — state serialization + encrypted-at-rest thuộc
// M2-PR5; header/envelope wire format thuộc envelope-v3 + M3 integration.
//
// Bootstrap (RFC 003 §8.1):
//   Initiator: RK=SK(X3DH), generate RA0, root-ratchet với SPK_B pub → CKs.
//     SPK_B pub đóng vai trò initial remote ratchet public.
//   Responder: RK=SK, root-ratchet nhận với (spk_priv, RA0_pub) → CKr, rồi
//     generate RB1 và hoàn tất nửa gửi → CKs. Làm cả hai nửa ngay tại init
//     cho deterministic; tương đương kết quả Signal classic.

import { canonicalJson, utf8ToBytes, bytesToBase64Url } from "./encoding";
import type { IdentityPublicJwk } from "./identity";
import { dhP256 } from "./x3dh";

export const DR_ROOT_INFO = "privatechat/dr-root/p256/v1";
export const DR_MESSAGE_INFO = "privatechat/dr-message/p256/v1";
export const DR_CHAIN_INFO = "privatechat/dr-chain/p256/v1";
export const DR_SUITE = "pc-dr-p256-v1";
export const DR_MAX_SKIP = 200;
export const DR_MAX_SKIPPED_KEYS = 1000;

export type DrErrorCode =
  | "dr-input-invalid"
  | "dr-key-invalid"
  | "dr-state-invalid"
  | "dr-gap-too-large"
  | "dr-skipped-cap-exceeded"
  | "dr-decrypt-failed"
  | "dr-counter-invalid"
  | "dr-ratchet-regression";

export class DrError extends Error {
  readonly code: DrErrorCode;
  constructor(code: DrErrorCode, message: string) {
    super(message);
    this.name = "DrError";
    this.code = code;
  }
}

function fail(code: DrErrorCode, message: string): never {
  throw new DrError(code, message);
}

// ---------- state shape ----------

export interface DrSessionState {
  v: 1;
  suite: typeof DR_SUITE;
  rk: Uint8Array;
  cks: Uint8Array | null;
  ckr: Uint8Array | null;
  localRatchetPrivateKey: CryptoKey;
  localRatchetPublicJwk: IdentityPublicJwk;
  remoteRatchetPublicJwk: IdentityPublicJwk | null;
  ns: number;
  nr: number;
  pn: number;
  /** key = `${rpkHashB64url}.${n}` → message key bytes. In-memory only;
   *  persistence/encryption thuộc M2-PR5. */
  skippedKeys: Map<string, Uint8Array>;
  /** Hashes của mọi remote ratchet public đã adopt (bao gồm current).
   *  Chống ratchet regression: envelope replay với rpk thuộc chain cũ
   *  không được phép trigger DH ratchet lùi — nếu legit reorder thì key
   *  phải nằm trong skippedKeys cache rồi. PCS phụ thuộc invariant này. */
  seenRatchetPubHashes: Set<string>;
}

export interface DrMessageKeys {
  rpk: IdentityPublicJwk;
  pn: number;
  n: number;
}

// ---------- KDF primitives ----------

async function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string,
  lengthBytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    ikm as BufferSource,
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt as BufferSource,
      info: utf8ToBytes(info) as BufferSource,
    },
    key,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, data as BufferSource);
  return new Uint8Array(sig);
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/**
 * Root ratchet (RFC 003 §8.2):
 *   out = HKDF-SHA256(ikm=DH, salt=RK, info="privatechat/dr-root/p256/v1", len=64)
 *   RK' = out[0:32]; CK = out[32:64]
 */
export async function kdfRootRatchet(
  rk: Uint8Array,
  dhOutput: Uint8Array,
): Promise<{ rk: Uint8Array; ck: Uint8Array }> {
  if (rk.length !== 32 || dhOutput.length !== 32) {
    fail("dr-input-invalid", "root ratchet input phải 32 bytes");
  }
  const out = await hkdfSha256(dhOutput, rk, DR_ROOT_INFO, 64);
  return { rk: out.slice(0, 32), ck: out.slice(32, 64) };
}

/**
 * Symmetric chain ratchet (RFC 003 §8.2):
 *   MK  = HMAC-SHA256(CK, 0x01 || "privatechat/dr-message/p256/v1")
 *   CK' = HMAC-SHA256(CK, 0x02 || "privatechat/dr-chain/p256/v1")
 */
export async function kdfChainStep(
  ck: Uint8Array,
): Promise<{ mk: Uint8Array; ckNext: Uint8Array }> {
  if (ck.length !== 32) {
    fail("dr-input-invalid", "chain key phải 32 bytes");
  }
  const mk = await hmacSha256(
    ck,
    concatBytes(new Uint8Array([0x01]), utf8ToBytes(DR_MESSAGE_INFO)),
  );
  const ckNext = await hmacSha256(
    ck,
    concatBytes(new Uint8Array([0x02]), utf8ToBytes(DR_CHAIN_INFO)),
  );
  return { mk, ckNext };
}

// ---------- key helpers ----------

export async function generateDrRatchetKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
}

export async function exportDrPublicJwk(
  publicKey: CryptoKey,
): Promise<IdentityPublicJwk> {
  const jwk = await crypto.subtle.exportKey("jwk", publicKey);
  if (!jwk.x || !jwk.y) {
    fail("dr-key-invalid", "không export được ratchet public JWK");
  }
  return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true, key_ops: [] };
}

function assertValidPublicJwk(jwk: IdentityPublicJwk, what: string): void {
  if (
    !jwk ||
    jwk.kty !== "EC" ||
    jwk.crv !== "P-256" ||
    typeof jwk.x !== "string" ||
    typeof jwk.y !== "string"
  ) {
    fail("dr-key-invalid", `${what} malformed`);
  }
}

/** Hash định danh ratchet public key cho skipped-key cache (RFC 003 §14.1). */
export async function drRatchetPubHash(jwk: IdentityPublicJwk): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    utf8ToBytes(canonicalJson(jwk)) as BufferSource,
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

async function skippedKeyId(jwk: IdentityPublicJwk, n: number): Promise<string> {
  return `${await drRatchetPubHash(jwk)}.${n}`;
}

// ---------- bootstrap ----------

/**
 * Initiator sau X3DH: RK = SK, generate RA0 (hoặc inject cho vectors),
 * root ratchet với SPK_B pub → sending chain đầu tiên. receiving chain
 * absent tới khi responder reply với ratchet public mới.
 */
export async function drInitInitiator(options: {
  sk: Uint8Array;
  remoteSpkPublicJwk: IdentityPublicJwk;
  ratchetKeypair?: CryptoKeyPair;
}): Promise<DrSessionState> {
  const { sk, remoteSpkPublicJwk } = options;
  if (sk.length !== 32) {
    fail("dr-input-invalid", "SK phải 32 bytes");
  }
  assertValidPublicJwk(remoteSpkPublicJwk, "remote SPK public JWK");
  const keypair = options.ratchetKeypair ?? (await generateDrRatchetKeyPair());
  const dh = await dhP256(keypair.privateKey, remoteSpkPublicJwk);
  const { rk, ck } = await kdfRootRatchet(sk, dh);
  return {
    v: 1,
    suite: DR_SUITE,
    rk,
    cks: ck,
    ckr: null,
    localRatchetPrivateKey: keypair.privateKey,
    localRatchetPublicJwk: await exportDrPublicJwk(keypair.publicKey),
    remoteRatchetPublicJwk: remoteSpkPublicJwk,
    ns: 0,
    nr: 0,
    pn: 0,
    skippedKeys: new Map(),
    seenRatchetPubHashes: new Set([await drRatchetPubHash(remoteSpkPublicJwk)]),
  };
}

/**
 * Responder sau X3DH: root-ratchet nhận bằng (spk_priv, RA0_pub) → CKr khớp
 * CKs của initiator, rồi generate ratchet keypair mới và hoàn tất nửa gửi.
 * Trả về state sẵn sàng cả decrypt lẫn reply.
 */
export async function drInitResponder(options: {
  sk: Uint8Array;
  spkKeypair: CryptoKeyPair;
  initiatorRatchetPublicJwk: IdentityPublicJwk;
  replyKeypair?: CryptoKeyPair;
}): Promise<DrSessionState> {
  const { sk, spkKeypair, initiatorRatchetPublicJwk } = options;
  if (sk.length !== 32) {
    fail("dr-input-invalid", "SK phải 32 bytes");
  }
  assertValidPublicJwk(initiatorRatchetPublicJwk, "initiator ratchet public JWK");
  const dhRecv = await dhP256(spkKeypair.privateKey, initiatorRatchetPublicJwk);
  const recv = await kdfRootRatchet(sk, dhRecv);
  const replyKeypair = options.replyKeypair ?? (await generateDrRatchetKeyPair());
  const dhSend = await dhP256(replyKeypair.privateKey, initiatorRatchetPublicJwk);
  const send = await kdfRootRatchet(recv.rk, dhSend);
  return {
    v: 1,
    suite: DR_SUITE,
    rk: send.rk,
    cks: send.ck,
    ckr: recv.ck,
    localRatchetPrivateKey: replyKeypair.privateKey,
    localRatchetPublicJwk: await exportDrPublicJwk(replyKeypair.publicKey),
    remoteRatchetPublicJwk: initiatorRatchetPublicJwk,
    ns: 0,
    nr: 0,
    pn: 0,
    skippedKeys: new Map(),
    seenRatchetPubHashes: new Set([await drRatchetPubHash(initiatorRatchetPublicJwk)]),
  };
}

// ---------- DH ratchet step ----------

async function dhRatchetStep(
  state: DrSessionState,
  newRemotePublicJwk: IdentityPublicJwk,
  injectedKeypair?: CryptoKeyPair,
): Promise<void> {
  state.pn = state.ns;
  state.ns = 0;
  state.nr = 0;
  state.remoteRatchetPublicJwk = newRemotePublicJwk;
  // Nửa nhận: root ratchet với local keypair hiện tại.
  const dhRecv = await dhP256(state.localRatchetPrivateKey, newRemotePublicJwk);
  const recv = await kdfRootRatchet(state.rk, dhRecv);
  state.rk = recv.rk;
  state.ckr = recv.ck;
  // Nửa gửi: keypair mới.
  const keypair = injectedKeypair ?? (await generateDrRatchetKeyPair());
  const dhSend = await dhP256(keypair.privateKey, newRemotePublicJwk);
  const send = await kdfRootRatchet(state.rk, dhSend);
  state.rk = send.rk;
  state.cks = send.ck;
  state.localRatchetPrivateKey = keypair.privateKey;
  state.localRatchetPublicJwk = await exportDrPublicJwk(keypair.publicKey);
}

// ---------- skip logic ----------

async function skipMessageKeys(
  state: DrSessionState,
  until: number,
): Promise<void> {
  if (!state.ckr) {
    if (until !== 0) {
      fail("dr-state-invalid", "không có receiving chain mà cần skip");
    }
    return;
  }
  if (!Number.isInteger(until) || until < 0) {
    fail("dr-counter-invalid", "skip target invalid");
  }
  if (state.nr + DR_MAX_SKIP < until) {
    fail(
      "dr-gap-too-large",
      `gap ${until - state.nr} vượt MAX_SKIP=${DR_MAX_SKIP} — cần resend/reset`,
    );
  }
  if (!state.remoteRatchetPublicJwk) {
    fail("dr-state-invalid", "thiếu remote ratchet public khi skip");
  }
  const rpk = state.remoteRatchetPublicJwk;
  while (state.nr < until) {
    if (state.skippedKeys.size >= DR_MAX_SKIPPED_KEYS) {
      fail(
        "dr-skipped-cap-exceeded",
        `skipped keys vượt hard cap ${DR_MAX_SKIPPED_KEYS}/session`,
      );
    }
    const { mk, ckNext } = await kdfChainStep(state.ckr);
    state.skippedKeys.set(await skippedKeyId(rpk, state.nr), mk);
    state.ckr = ckNext;
    state.nr += 1;
  }
}

// ---------- encrypt/decrypt ----------

function assertCounter(n: number, what: string): void {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) {
    fail("dr-counter-invalid", `${what} invalid`);
  }
}

/**
 * Encrypt một message trên sending chain. Mutate state: derive MK tại Ns,
 * advance CKs và Ns TRƯỚC khi trả kết quả (RFC 003 §8.2 — advance trước
 * khi coi encrypt là committed; caller persist state mới trước khi dùng
 * ciphertext thật). `iv` inject được cho golden vectors.
 */
/**
 * Send-side key derivation THUẦN — chain advance + mk, KHÔNG encrypt.
 * Composition đúng cho envelope v3 (RFC 003 sec.9): envelope layer là AEAD
 * duy nhất, keyed bằng mk với AAD binding recipient device. Mutation semantics
 * giống hệt drEncrypt: advance TRƯỚC khi coi là committed (prefer-gap-over-reuse).
 */
export async function drDeriveSendKey(state: DrSessionState): Promise<{
  header: DrMessageKeys;
  mk: Uint8Array;
}> {
  if (!state.cks) {
    fail("dr-state-invalid", "không có sending chain");
  }
  const n = state.ns;
  assertCounter(n, "send counter");
  const { mk, ckNext } = await kdfChainStep(state.cks);
  // Advance TRƯỚC khi dùng mk — nếu tầng ngoài encrypt throw thì counter vẫn
  // đã burn, đúng nguyên tắc prefer-gap-over-reuse.
  state.cks = ckNext;
  state.ns += 1;
  return {
    header: { rpk: state.localRatchetPublicJwk, pn: state.pn, n },
    mk,
  };
}

export async function drEncrypt(
  state: DrSessionState,
  plaintext: Uint8Array,
  aad: Uint8Array,
  options: { iv?: Uint8Array } = {},
): Promise<{
  header: DrMessageKeys;
  iv: Uint8Array;
  ciphertext: Uint8Array;
  mk: Uint8Array;
}> {
  const { header, mk } = await drDeriveSendKey(state);
  const iv =
    options.iv ?? crypto.getRandomValues(new Uint8Array(12));
  if (iv.length !== 12) {
    fail("dr-input-invalid", "iv phải 12 bytes");
  }
  const key = await crypto.subtle.importKey(
    "raw",
    mk as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource },
      key,
      plaintext as BufferSource,
    ),
  );
  return {
    header,
    iv,
    ciphertext: ct,
    mk,
  };
}

/**
 * Decrypt một message trên receiving chain. Xử lý out-of-order qua skipped
 * cache, DH ratchet step khi rpk mới, fail-closed khi gap quá lớn hoặc cap.
 * Mutate state; caller persist trước khi render plaintext (M2-PR5/M3).
 */
export interface DrRecvKeyResult {
  mk: Uint8Array;
  /**
   * Deferred commit — CHỈ gọi sau khi AEAD open thành công ở tầng ngoài.
   * Tampered ciphertext không được phép burn chain position của message thật
   * hoặc xoá skipped key của message hợp lệ. Idempotent trong cùng một derive.
   */
  commit: () => void;
}

/**
 * Recv-side key derivation THUẦN cho composition envelope v3: thực hiện mọi
 * chain logic (skipped cache hit, ratchet step, regression protection, gap
 * skip) và trả mk + deferred commit. AEAD thuộc envelope layer — caller:
 *   1. parseEnvelopeV3 (keyless) → ratchet header
 *   2. drDeriveRecvKey → mk + commit
 *   3. openEnvelopeV3 với mk — nếu AEAD pass thì commit(), fail thì bỏ
 *
 * Mutation semantics: skip caching/ratchet step xảy ra trong derive (self-healing
 * theo thiết kế Signal); chain advance + skipped-key deletion CHỈ trong commit.
 */
export async function drDeriveRecvKey(
  state: DrSessionState,
  header: DrMessageKeys,
  options: { injectedRatchetKeypair?: CryptoKeyPair } = {},
): Promise<DrRecvKeyResult> {
  assertValidPublicJwk(header.rpk, "header ratchet public JWK");
  assertCounter(header.n, "header n");
  assertCounter(header.pn, "header pn");

  // 1. Skipped cache hit — out-of-order message của chain cũ/hiện tại.
  const skipId = await skippedKeyId(header.rpk, header.n);
  const cached = state.skippedKeys.get(skipId);
  if (cached) {
    let committed = false;
    return {
      mk: cached,
      commit: () => {
        if (committed) return;
        committed = true;
        state.skippedKeys.delete(skipId);
      },
    };
  }

  // 2. Ratchet step nếu remote công bố ratchet public mới.
  const remoteChanged =
    !state.remoteRatchetPublicJwk ||
    canonicalJson(state.remoteRatchetPublicJwk) !== canonicalJson(header.rpk);
  if (remoteChanged) {
    const incomingHash = await drRatchetPubHash(header.rpk);
    if (state.seenRatchetPubHashes.has(incomingHash)) {
      // rpk thuộc chain đã từng adopt — nếu là reorder hợp lệ thì key phải
      // đã nằm trong skipped cache (miss ở trên). Envelope replay/forge tới
      // đây tuyệt đối không được ratchet lùi: ratchet lùi phá PCS và desync
      // session vĩnh viễn.
      fail(
        "dr-ratchet-regression",
        "ratchet public thuộc chain cũ nhưng key không có trong skipped cache — replay hoặc desync, cần session reset",
      );
    }
    // Skip phần còn lại của chain hiện tại tới PN mà sender báo.
    if (state.ckr) {
      await skipMessageKeys(state, header.pn);
    }
    await dhRatchetStep(state, header.rpk, options.injectedRatchetKeypair);
    state.seenRatchetPubHashes.add(incomingHash);
  }

  // 3. Skip trong chain hiện tại tới n, rồi derive MK tại n.
  await skipMessageKeys(state, header.n);
  if (!state.ckr) {
    fail("dr-state-invalid", "không có receiving chain sau ratchet step");
  }
  if (state.nr !== header.n) {
    fail("dr-counter-invalid", "chain position lệch sau skip");
  }
  const { mk, ckNext } = await kdfChainStep(state.ckr);
  let committed = false;
  return {
    mk,
    commit: () => {
      if (committed) return;
      committed = true;
      state.ckr = ckNext;
      state.nr += 1;
    },
  };
}

export async function drDecrypt(
  state: DrSessionState,
  header: DrMessageKeys,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  aad: Uint8Array,
  options: { injectedRatchetKeypair?: CryptoKeyPair } = {},
): Promise<{ plaintext: Uint8Array; mk: Uint8Array }> {
  if (iv.length !== 12) {
    fail("dr-input-invalid", "iv phải 12 bytes");
  }
  const { mk, commit } = await drDeriveRecvKey(state, header, options);
  const plaintext = await decryptWithMk(mk, iv, ciphertext, aad);
  // Chỉ commit sau khi GCM pass — tampered ciphertext không được phép burn
  // chain position của message thật hoặc xoá skipped key hợp lệ.
  commit();
  return { plaintext, mk };
}

async function decryptWithMk(
  mk: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    mk as BufferSource,
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource },
        key,
        ciphertext as BufferSource,
      ),
    );
  } catch {
    fail("dr-decrypt-failed", "AES-GCM open thất bại — tampered hoặc sai key");
  }
}
