// Sender key AES-GCM-256 per (owner × conv) + key_version.
// - Lazy create lúc join/first-send; wrap cho audience (members + self + parents
//   nếu owner là child) → rows conversation_member_keys.
// - Rotate khi member bị kick: key_version++ + sender key mới + wrap audience mới.
// - Plaintext sender key chỉ trong memory (unlockStore.senderKeyCache).
// (docs/crypto.md §Sender keys & audience wrap — contract freeze §work-plan)

import { unwrapKey, wrapKey } from "./audience";
import {
  base64UrlToBytes,
  bytesToHex,
  bytesToPgBytea,
  pgByteaToBytes,
  randomBytes,
  toBytes,
  utf8ToBytes,
} from "./encoding";
import { publicKeyFingerprint, type IdentityPublicJwk } from "./identity";
import {
  exportAesGcmKeyRaw,
  generateAesGcmKey,
  importAesGcmKey,
} from "./providers";
import {
  assertPeerSendTrusted,
  canBackfillWithPeerPin,
  observePeerPublicKey,
  requestPeerHistory,
} from "./peer-pin";
import { useUnlockStore } from "@/lib/stores/unlock";
import { createClient } from "@/lib/supabase/client";

const SENDER_KEY_INFO = "senderkey-v1";

// ---------- row shapes (TODO: replace with generated types/database.ts) ----------

export interface MemberKeyRow {
  conversation_id: string;
  owner_id: string;
  audience_id: string;
  key_version: number;
  /** bytea — select trả "\x<hex>", insert nhận cùng format. */
  wrapped_key: string;
  iv: string;
}

export interface MemberKeyRowRaw {
  conversation_id: string;
  owner_id: string;
  audience_id: string;
  key_version: number;
  wrapped_key: Uint8Array;
  iv: Uint8Array;
}

export interface AudienceMember {
  userId: string;
  publicKey: IdentityPublicJwk | JsonWebKey | CryptoKey;
}

// ---------- generate / import ----------

/** Sender key mới — extractable vì owner phải wrap cho audience. Memory only. */
export async function generateSenderKey(): Promise<CryptoKey> {
  // extractable — cần export raw để wrap; key sống chỉ trong memory
  return generateAesGcmKey({
    extractable: true,
    usages: ["encrypt", "decrypt"],
  });
}

/** Raw 32B của sender key — input cho wrapKey(). Chỉ gọi với key mình sở hữu. */
export async function exportSenderKey(key: CryptoKey): Promise<Uint8Array> {
  return exportAesGcmKeyRaw(key);
}

/** Raw → CryptoKey (non-extractable cho phía audience — không cần re-wrap). */
export async function importSenderKey(
  raw: Uint8Array | ArrayBuffer,
): Promise<CryptoKey> {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  return importAesGcmKey({
    raw: bytes,
    extractable: false,
    usages: ["encrypt", "decrypt"],
  });
}

// ---------- wrap cho audience ----------

/**
 * Wrap sender key cho toàn bộ audience → rows sẵn sàng insert
 * conversation_member_keys (bytea fields encode sẵn "\x<hex>").
 *
 * LƯU Ý audience nên BAO GỒM cả owner (audience_id = owner_id): self-wrap cho
 * phép device mới của owner recover sender key cũ → đọc lại history của chính
 * mình. ECDH(self_priv, self_pub) hợp lệ.
 */
export async function wrapSenderKeyForAudience(args: {
  convId: string;
  ownerId: string;
  ownerPrivateKey: CryptoKey;
  senderKey: CryptoKey | Uint8Array;
  audience: AudienceMember[];
  keyVersion: number;
}): Promise<MemberKeyRow[]> {
  const { convId, ownerId, ownerPrivateKey, senderKey, audience, keyVersion } =
    args;
  const raw =
    senderKey instanceof CryptoKey ? await exportSenderKey(senderKey) : senderKey;
  const rows: MemberKeyRow[] = [];
  for (const m of audience) {
    const { wrappedKey, iv } = await wrapKey(
      ownerPrivateKey,
      m.publicKey,
      raw,
      convId,
      SENDER_KEY_INFO,
    );
    rows.push({
      conversation_id: convId,
      owner_id: ownerId,
      audience_id: m.userId,
      key_version: keyVersion,
      wrapped_key: bytesToPgBytea(wrappedKey),
      iv: bytesToPgBytea(iv),
    });
  }
  return rows;
}

/** Audience unwrap 1 row → plaintext sender key CryptoKey. */
export async function unwrapSenderKey(args: {
  convId: string;
  myPrivateKey: CryptoKey;
  ownerPublicKey: CryptoKey | IdentityPublicJwk | JsonWebKey;
  wrappedKey: Uint8Array | string;
  iv: Uint8Array | string;
}): Promise<CryptoKey> {
  const raw = await unwrapKey(
    args.myPrivateKey,
    args.ownerPublicKey,
    toBytes(args.wrappedKey),
    toBytes(args.iv),
    args.convId,
    SENDER_KEY_INFO,
  );
  return importSenderKey(raw);
}

// ---------- DB glue (browser supabase client, RLS: audience_id=self) ----------

// Plaintext sender keys cache trong unlockStore.senderKeys (wipe khi lock()).
// Public JWKs là public data → cache module-level an toàn.
const pubkeyCache = new Map<string, IdentityPublicJwk>();

/** Xoá sender-key cache (không đụng identity) + pubkey cache. */
export function clearSenderKeyCache() {
  useUnlockStore.getState().senderKeys.clear();
  pubkeyCache.clear();
}

/** Publish/read-back và trust UI dùng chung invalidation; không giữ public key
 *  cũ vô hạn sau khi identity được re-publish. */
export function invalidatePublicKeyCache(userId?: string): void {
  if (userId) pubkeyCache.delete(userId);
  else pubkeyCache.clear();
}

class MissingIdentityPublicKeyError extends Error {
  readonly code = "identity_key_missing";
}

async function fetchPublicKey(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  opts: {
    forceRefresh?: boolean;
    ownerUid?: string;
    requireSendTrust?: boolean;
  } = {},
): Promise<IdentityPublicJwk> {
  const cached = opts.forceRefresh ? undefined : pubkeyCache.get(userId);
  let jwk = cached;
  if (!jwk) {
    const { data, error } = await supabase
      .from("profiles")
      .select("identity_public_key")
      .eq("id", userId)
      .single();
    if (error) throw error;
    if (!data?.identity_public_key) throw new MissingIdentityPublicKeyError();
    jwk = data.identity_public_key as IdentityPublicJwk;
  }
  if (opts.ownerUid && opts.ownerUid !== userId) {
    const pin = await observePeerPublicKey(opts.ownerUid, userId, jwk);
    if (opts.requireSendTrust) assertPeerSendTrusted(pin);
  }
  pubkeyCache.set(userId, jwk);
  return jwk;
}

/**
 * Contract freeze: getSenderKey(convId, ownerId) → CryptoKey của owner trong
 * conv (để decrypt tin của owner). Tự lấy row member_keys audience=me +
 * public key owner từ profiles. `keyVersion` optional — mặc định mới nhất.
 */
export async function getSenderKey(
  convId: string,
  ownerId: string,
  keyVersion?: number,
): Promise<CryptoKey> {
  const identity = useUnlockStore.getState().identityKey;
  if (!identity?.privateKey) {
    throw new Error("App chưa unlock — không có identity private key");
  }
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Chưa đăng nhập");

  let query = supabase
    .from("conversation_member_keys")
    .select("wrapped_key, iv, key_version")
    .eq("conversation_id", convId)
    .eq("owner_id", ownerId)
    .eq("audience_id", user.id)
    .order("key_version", { ascending: false })
    .limit(1);
  if (keyVersion !== undefined) {
    query = query.eq("key_version", keyVersion);
  }
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new Error(
      `Không có wrapped key (conv=${convId} owner=${ownerId} v=${keyVersion ?? "latest"})`,
    );
  }
  const version = data.key_version as number;
  const hit = useUnlockStore
    .getState()
    .getSenderKey(convId, ownerId, version);
  if (hit) return hit;

  const ownerPub =
    ownerId === user.id && identity.publicKey
      ? identity.publicKey
      : await fetchPublicKey(supabase, ownerId, { ownerUid: user.id });
  const key = await unwrapSenderKey({
    convId,
    myPrivateKey: identity.privateKey,
    ownerPublicKey: ownerPub,
    wrappedKey: pgByteaToBytes(data.wrapped_key as string),
    iv: pgByteaToBytes(data.iv as string),
  });
  useUnlockStore.getState().cacheSenderKey(convId, ownerId, version, key);
  return key;
}

interface ConvAudienceState {
  audience: AudienceMember[];
  fingerprint: string;
}

export function audienceDriftFingerprint(
  memberIds: Iterable<string>,
  parentIds: Iterable<string>,
): string {
  return `members:${[...memberIds].sort().join(",")}|parents:${[...parentIds].sort().join(",")}`;
}

export async function audienceKeyDriftFingerprint(
  audience: AudienceMember[],
): Promise<string> {
  const entries = await Promise.all(
    audience.map(async (member) =>
      `${member.userId}:${await publicKeyFingerprint(member.publicKey)}`,
    ),
  );
  return entries.sort().join(",");
}

/** Audience + drift fingerprint. Parent IDs nằm trong fingerprint kể cả khi
 *  chưa enroll để parent add/remove không bao giờ lọt khỏi rotation guard. */
async function getConvAudienceState(convId: string): Promise<ConvAudienceState> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Chưa đăng nhập");
  const me = user.id;
  const myIdentity = useUnlockStore.getState().identityKey;

  const { data: members, error: mErr } = await supabase
    .from("conversation_members")
    .select("user_id")
    .eq("conversation_id", convId);
  if (mErr) throw mErr;
  const memberIds = new Set<string>(
    (members ?? []).map((m) => m.user_id as string),
  );
  memberIds.add(me);

  const { data: myChildRows, error: childErr } = await supabase
    .from("family_members")
    .select("family_id")
    .eq("user_id", me)
    .eq("role", "child");
  if (childErr) throw childErr;
  const familyIds = (myChildRows ?? []).map((r) => r.family_id as string);
  const parentIds = new Set<string>();
  if (familyIds.length > 0) {
    const { data: parents, error: parentErr } = await supabase
      .from("family_members")
      .select("user_id")
      .in("family_id", familyIds)
      .in("role", ["dad", "mom"]);
    if (parentErr) throw parentErr;
    for (const p of parents ?? []) parentIds.add(p.user_id as string);
  }

  const ids = new Set<string>([...memberIds, ...parentIds]);
  const audience: AudienceMember[] = [];
  for (const uid of ids) {
    if (uid === me && myIdentity?.publicKey) {
      audience.push({ userId: uid, publicKey: myIdentity.publicKey });
      continue;
    }
    try {
      audience.push({
        userId: uid,
        publicKey: await fetchPublicKey(supabase, uid, {
          // Encrypt path phải thấy key mới để TOFU phát hiện substitution;
          // cache chỉ phục vụ decrypt/UI giữa các lần fresh check.
          forceRefresh: true,
          ownerUid: me,
          requireSendTrust: true,
        }),
      });
    } catch (error) {
      // Late-enroll là migration path được phép: bỏ qua riêng trường hợp chưa
      // có key, mọi lỗi network/RLS/trust khác fail-closed.
      if ((error as { code?: string })?.code === "identity_key_missing") continue;
      throw error;
    }
  }
  return {
    audience,
    // Verify một changed key làm fingerprint đổi → rotate version mới cho tin
    // mới, thay vì re-wrap version cũ (vốn cũng mở history ngoài ý muốn).
    fingerprint: `${audienceDriftFingerprint(memberIds, parentIds)}|keys:${await audienceKeyDriftFingerprint(audience)}`,
  };
}

// ---------- guarded message RPC: expected audience fingerprint ----------

export interface MessageAudienceProfileRow {
  id: string;
  identity_public_key: JsonWebKey | null;
}

export interface MessageAudienceSnapshot {
  fingerprint: string;
  keyVersion: number;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function canonicalUuid(value: string, field: string): string {
  const normalized = typeof value === "string" ? value.toLowerCase() : "";
  if (!UUID_PATTERN.test(normalized)) {
    throw new Error(`${field} phải là UUID`);
  }
  return normalized;
}

function sortedUniqueUuids(values: Iterable<string>, field: string): string[] {
  return [
    ...new Set([...values].map((value) => canonicalUuid(value, field))),
  ].sort();
}

function assertPositiveKeyVersion(keyVersion: number): void {
  if (!Number.isSafeInteger(keyVersion) || keyVersion <= 0) {
    throw new Error("sender_key_version phải là số nguyên dương");
  }
}

function invalidAudienceKey(uid: string): Error {
  return Object.assign(new Error(`invalid identity_public_key for ${uid}`), {
    code: "invalid_identity_public_key",
  });
}

function canonicalP256Coordinate(value: unknown, uid: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw invalidAudienceKey(uid);
  }
  try {
    const decoded = base64UrlToBytes(value);
    if (decoded.length !== 32) throw invalidAudienceKey(uid);
  } catch (error) {
    if ((error as { code?: string })?.code === "invalid_identity_public_key") {
      throw error;
    }
    throw invalidAudienceKey(uid);
  }
  return value;
}

/**
 * Canonical PCAUD01 dùng chung với guarded message RPC. Không có trailing
 * newline; self key luôn đến từ `profiles`, không từ keypair trong memory.
 */
export function buildMessageAudienceCanonical(args: {
  convId: string;
  ownerUid: string;
  keyVersion: number;
  memberIds: Iterable<string>;
  parentIds: Iterable<string>;
  profiles: Iterable<MessageAudienceProfileRow>;
}): string {
  const convId = canonicalUuid(args.convId, "conv");
  const ownerUid = canonicalUuid(args.ownerUid, "owner");
  assertPositiveKeyVersion(args.keyVersion);
  const memberIds = sortedUniqueUuids(
    [...args.memberIds, ownerUid],
    "member",
  );
  const parentIds = sortedUniqueUuids(args.parentIds, "parent");
  const audienceIds = sortedUniqueUuids(
    [...memberIds, ...parentIds],
    "audience",
  );
  const audienceIdSet = new Set(audienceIds);
  const profiles = new Map<string, JsonWebKey | null>();
  for (const row of args.profiles) {
    const uid = canonicalUuid(row.id, "profile");
    if (audienceIdSet.has(uid)) profiles.set(uid, row.identity_public_key);
  }

  const keys = audienceIds.map((uid) => {
    if (!profiles.has(uid)) return `${uid}:missing-profile`;
    const jwk = profiles.get(uid);
    if (jwk === null) return `${uid}:missing-key`;
    if (!jwk || typeof jwk !== "object" || jwk.crv !== "P-256") {
      throw invalidAudienceKey(uid);
    }
    const x = canonicalP256Coordinate(jwk.x, uid);
    const y = canonicalP256Coordinate(jwk.y, uid);
    return `${uid}:P-256.${x}.${y}`;
  });

  return [
    "PCAUD01",
    `conv=${convId}`,
    `owner=${ownerUid}`,
    `sender_key_version=${args.keyVersion}`,
    `members=${memberIds.join(",")}`,
    `parents=${parentIds.join(",")}`,
    `keys=${keys.join(",")}`,
  ].join("\n");
}

/** SHA-256 UTF-8, lowercase hex; không thêm newline vào canonical input. */
export async function hashMessageAudienceCanonical(
  canonical: string,
): Promise<string> {
  return bytesToHex(
    await crypto.subtle.digest("SHA-256", utf8ToBytes(canonical)),
  );
}

/**
 * Fresh server snapshot cho guarded message RPC. Gọi với đúng version sender
 * key đã dùng trong AAD/ciphertext. Null/missing profile giữ late-enroll;
 * changed peer key, invalid JWK, network và RLS errors đều chặn trước RPC.
 */
export async function getMessageAudienceSnapshot(
  convId: string,
  ownerUid: string,
  keyVersion: number,
): Promise<MessageAudienceSnapshot> {
  const conv = canonicalUuid(convId, "conv");
  const owner = canonicalUuid(ownerUid, "owner");
  assertPositiveKeyVersion(keyVersion);
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Chưa đăng nhập");
  if (canonicalUuid(user.id, "authenticated user") !== owner) {
    throw new Error("ownerUid không khớp phiên đăng nhập");
  }

  const { data: members, error: memberError } = await supabase
    .from("conversation_members")
    .select("user_id")
    .eq("conversation_id", conv);
  if (memberError) throw memberError;
  const memberIds = new Set<string>(
    (members ?? []).map((row) => row.user_id as string),
  );
  memberIds.add(owner);

  const { data: childRows, error: childError } = await supabase
    .from("family_members")
    .select("family_id")
    .eq("user_id", owner)
    .eq("role", "child");
  if (childError) throw childError;
  const familyIds = (childRows ?? []).map((row) => row.family_id as string);
  const parentIds = new Set<string>();
  if (familyIds.length > 0) {
    const { data: parents, error: parentError } = await supabase
      .from("family_members")
      .select("user_id")
      .in("family_id", familyIds)
      .in("role", ["dad", "mom"]);
    if (parentError) throw parentError;
    for (const row of parents ?? []) parentIds.add(row.user_id as string);
  }

  const audienceIds = sortedUniqueUuids(
    [...memberIds, ...parentIds],
    "audience",
  );
  const { data: profileRows, error: profileError } = await supabase
    .from("profiles")
    .select("id, identity_public_key")
    .in("id", audienceIds);
  if (profileError) throw profileError;
  const profiles = (profileRows ?? []) as MessageAudienceProfileRow[];
  const canonical = buildMessageAudienceCanonical({
    convId: conv,
    ownerUid: owner,
    keyVersion,
    memberIds,
    parentIds,
    profiles,
  });

  // Preflight dùng đúng JWK vừa đưa vào canonical, không cache và không đụng
  // self pin. First-seen unverified là TOFU hợp lệ; changed vẫn fail-closed.
  for (const row of profiles) {
    const uid = canonicalUuid(row.id, "profile");
    if (uid === owner || row.identity_public_key === null) continue;
    const pin = await observePeerPublicKey(
      owner,
      uid,
      row.identity_public_key as IdentityPublicJwk,
    );
    assertPeerSendTrusted(pin);
  }

  return {
    fingerprint: await hashMessageAudienceCanonical(canonical),
    keyVersion,
  };
}

/** Audience của tôi trong conv = members + self + parents (đã publish key). */
export async function listConvAudience(
  convId: string,
): Promise<AudienceMember[]> {
  return (await getConvAudienceState(convId)).audience;
}

/**
 * Đảm bảo sender key của TÔI trong conv: đã có → trả về {key, keyVersion};
 * chưa có → generate + wrap audience + insert rows (RLS: owner_id=auth.uid()).
 * Gọi lazy trước first-send.
 */
export async function ensureMySenderKey(
  convId: string,
): Promise<{ key: CryptoKey; keyVersion: number }> {
  const identity = useUnlockStore.getState().identityKey;
  if (!identity?.privateKey) throw new Error("App chưa unlock");
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Chưa đăng nhập");
  const me = user.id;

  // Đã có row self → unwrap (kể cả device mới recover được)
  const { data: existing } = await supabase
    .from("conversation_member_keys")
    .select("wrapped_key, iv, key_version")
    .eq("conversation_id", convId)
    .eq("owner_id", me)
    .eq("audience_id", me)
    .order("key_version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing) {
    const version = existing.key_version as number;
    const hit = useUnlockStore.getState().getSenderKey(convId, me, version);
    if (hit) return { key: hit, keyVersion: version };
    // Self-unwrap: pubkey trong memory authoritative hơn profiles (có thể lag).
    const myPub = identity.publicKey ?? (await fetchPublicKey(supabase, me));
    const key = await unwrapSenderKey({
      convId,
      myPrivateKey: identity.privateKey,
      ownerPublicKey: myPub,
      wrappedKey: pgByteaToBytes(existing.wrapped_key as string),
      iv: pgByteaToBytes(existing.iv as string),
    });
    useUnlockStore.getState().cacheSenderKey(convId, me, version, key);
    return { key, keyVersion: version };
  }

  // Chưa có → tạo mới version 1. Trust + drift query xong mới generate/wrap;
  // first-seen unverified được phép (TOFU), changed bị chặn trong state helper.
  const state = await getConvAudienceState(convId);
  const key = await generateSenderKey();
  const rows = await wrapSenderKeyForAudience({
    convId,
    ownerId: me,
    ownerPrivateKey: identity.privateKey,
    senderKey: key,
    audience: state.audience,
    keyVersion: 1,
  });
  // Race: 2 device cùng enroll đồng thời → pk conflict (conv,owner,audience,v1).
  // MVP: ném lỗi — retry sẽ đi nhánh `existing` và recover đúng key.
  const { error } = await supabase.from("conversation_member_keys").insert(rows);
  if (error) throw error;
  const { setOwnedMeta } = await import("@/lib/db");
  await setOwnedMeta(me, `audience:${convId}`, state.fingerprint);
  useUnlockStore.getState().cacheSenderKey(convId, me, 1, key);
  return { key, keyVersion: 1 };
}

/**
 * Rotate sau khi kick member: key_version++ + sender key mới + wrap audience MỚI
 * (không gồm người bị kick). Trả về rows — caller insert; row cũ giữ nguyên để
 * history cũ vẫn giải được (kicked member giữ được quyền đọc tin cũ — đã ghi
 * trong threat model).
 */
export async function rotateSenderKey(args: {
  convId: string;
  newKeyVersion: number;
  audience: AudienceMember[];
}): Promise<{ key: CryptoKey; rows: MemberKeyRow[] }> {
  const identity = useUnlockStore.getState().identityKey;
  if (!identity?.privateKey) throw new Error("App chưa unlock");
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Chưa đăng nhập");

  const key = await generateSenderKey();
  const rows = await wrapSenderKeyForAudience({
    convId: args.convId,
    ownerId: user.id,
    ownerPrivateKey: identity.privateKey,
    senderKey: key,
    audience: args.audience,
    keyVersion: args.newKeyVersion,
  });
  const { error } = await supabase
    .from("conversation_member_keys")
    .insert(rows);
  if (error) throw error;
  useUnlockStore
    .getState()
    .cacheSenderKey(args.convId, user.id, args.newKeyVersion, key);
  return { key, rows };
}

/** Random sender key raw (test vector / import path). */
export function randomSenderKeyBytes(): Uint8Array {
  return randomBytes(32);
}

export const ROTATION_READBACK_UNVERIFIED = "rotation_readback_unverified";

function rotationReadbackError(): Error {
  return Object.assign(
    new Error(
      "Rotation conflict: không chứng minh được đủ wrapped keys của audience hiện tại",
    ),
    { code: ROTATION_READBACK_UNVERIFIED },
  );
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Chứng minh winner của một rotation conflict thực sự chứa đúng một wrapped row
 * cho MỌI audience hiện tại, dưới đúng public key và cùng một sender key.
 *
 * Owner unwrap được từng row bằng ECDH(owner_priv, audience_pub), nên không cần
 * private key của audience. Self-row được unwrap và làm chuẩn để so mọi row còn
 * lại. Thiếu/thừa audience, RLS che row, sai public key hoặc sai sender key đều
 * fail-closed. Không bao giờ mark synced chỉ bằng sự tồn tại của self-row.
 */
export async function assertRotationReadBack(args: {
  convId: string;
  ownerId: string;
  ownerPrivateKey: CryptoKey;
  keyVersion: number;
  audience: AudienceMember[];
  rows: MemberKeyRow[];
}): Promise<void> {
  try {
    const expected = new Map(args.audience.map((m) => [m.userId, m] as const));
    const self = expected.get(args.ownerId);
    if (!self || expected.size !== args.audience.length) {
      throw new Error("invalid audience");
    }
    const rowsByAudience = new Map<string, MemberKeyRow>();
    for (const row of args.rows) {
      if (
        row.conversation_id !== args.convId ||
        row.owner_id !== args.ownerId ||
        row.key_version !== args.keyVersion ||
        !expected.has(row.audience_id) ||
        rowsByAudience.has(row.audience_id)
      ) {
        throw new Error("unexpected rotation row");
      }
      rowsByAudience.set(row.audience_id, row);
    }
    if (rowsByAudience.size !== expected.size) {
      throw new Error("incomplete rotation rows");
    }

    const selfRow = rowsByAudience.get(args.ownerId)!;
    const expectedRaw = await unwrapKey(
      args.ownerPrivateKey,
      self.publicKey,
      pgByteaToBytes(selfRow.wrapped_key),
      pgByteaToBytes(selfRow.iv),
      args.convId,
      SENDER_KEY_INFO,
    );
    if (expectedRaw.length !== 32) throw new Error("invalid sender key");

    for (const member of args.audience) {
      const row = rowsByAudience.get(member.userId);
      if (!row) throw new Error("missing audience wrap");
      const raw = await unwrapKey(
        args.ownerPrivateKey,
        member.publicKey,
        pgByteaToBytes(row.wrapped_key),
        pgByteaToBytes(row.iv),
        args.convId,
        SENDER_KEY_INFO,
      );
      if (!sameBytes(raw, expectedRaw)) {
        throw new Error("audience sender key mismatch");
      }
    }
  } catch {
    throw rotationReadbackError();
  }
}

/** Fingerprint completion của backfill phải đổi khi owner, versions hoặc bất
 *  kỳ audience public key nào đổi; chỉ sorted UID là không đủ. */
export async function audienceBackfillFingerprint(args: {
  ownerUid: string;
  convId: string;
  audience: AudienceMember[];
  keyVersions: Iterable<number>;
}): Promise<string> {
  const versions = [...new Set(args.keyVersions)].sort((a, b) => a - b);
  return `owner:${args.ownerUid}|conv:${args.convId}|versions:${versions.join(",")}|keys:${await audienceKeyDriftFingerprint(args.audience)}`;
}

/** Chỉ transition đã verify + approve lại mới được REPLACE wrap cũ. Audience
 *  không đổi key luôn đi insert-only để giữ wrapped rows cho các thiết bị cũ. */
export function shouldReplaceHistoryWraps(pin: {
  status: string;
  previous_fingerprint: string | null;
  history_approved_at: number | null;
}): boolean {
  return (
    pin.status === "verified" &&
    pin.previous_fingerprint !== null &&
    pin.history_approved_at !== null
  );
}

export function partitionAudienceBackfillRows(
  rows: MemberKeyRow[],
  replaceAudienceIds: ReadonlySet<string>,
): { insertRows: MemberKeyRow[]; replaceRows: MemberKeyRow[] } {
  const insertRows: MemberKeyRow[] = [];
  const replaceRows: MemberKeyRow[] = [];
  for (const row of rows) {
    (replaceAudienceIds.has(row.audience_id) ? replaceRows : insertRows).push(
      row,
    );
  }
  return { insertRows, replaceRows };
}

/**
 * Drift guard — gọi trước MỖI lần encrypt send.
 *
 * Member/parent-set hoặc trusted audience key đổi → sender key của tôi phải
 * rotate sang audience mới trước khi gửi tiếp, nếu không: (a) member mới
 * không đọc được tin tôi, (b) member bị kick vẫn đọc được tin mới, (c) key
 * vừa verify không có forward boundary. Compare fingerprint members + parents
 * + audience keys vs owned meta `audience:<conv>`; khác → rotate v+1 (đã có
 * key) hoặc để ensureMySenderKey tạo v1 (chưa có).
 *
 * Trả true nếu đã rotate → caller evict myKeyCache (version cũ stale).
 */
export async function syncAudienceIfNeeded(convId: string): Promise<boolean> {
  const identity = useUnlockStore.getState().identityKey;
  if (!identity?.privateKey) throw new Error("App chưa unlock");
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Chưa đăng nhập");
  const me = user.id;

  // Luôn fresh-check peer keys, kể cả khi member/parent fingerprint không đổi.
  // changed → throw trước cả early-return; network/RLS cũng không fail-open.
  const state = await getConvAudienceState(convId);
  const { getOwnedMeta, setOwnedMeta } = await import("@/lib/db");
  const stored = await getOwnedMeta(me, `audience:${convId}`);
  // TUYỆT ĐỐI không fallback global `getMeta("audience:...")`: metadata đó
  // không có owner đáng tin và có thể làm account A chặn rotation của account B.
  // Thiếu owned completion thì buộc đi đường rotate/read-back, không suy đoán.
  if (stored === state.fingerprint) return false;

  const { data: mine, error: mineErr } = await supabase
    .from("conversation_member_keys")
    .select("key_version")
    .eq("conversation_id", convId)
    .eq("owner_id", me)
    .eq("audience_id", me)
    .order("key_version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (mineErr) throw mineErr;

  // ensureMySenderKey sẽ tạo v1 và ghi fingerprint SAU insert thành công.
  if (!mine) return false;

  const nextVersion = (mine.key_version as number) + 1;
  try {
    await rotateSenderKey({
      convId,
      newKeyVersion: nextVersion,
      audience: state.audience,
    });
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "23505") {
      // Read-back phải chứng minh EXACT audience + từng wrap bằng crypto.
      // `cmk_select_owner` cho owner đọc đủ rows, kể cả hidden extra wraps của
      // winner; thiếu chứng cứ vẫn throw, không ghi fingerprint. Lần gọi sau
      // đọc latest version và rotate version mới (một attempt/call).
      const { data: currentRows, error: readErr } = await supabase
        .from("conversation_member_keys")
        .select(
          "conversation_id,owner_id,audience_id,key_version,wrapped_key,iv",
        )
        .eq("conversation_id", convId)
        .eq("owner_id", me)
        .eq("key_version", nextVersion);
      if (readErr) throw readErr;
      await assertRotationReadBack({
        convId,
        ownerId: me,
        ownerPrivateKey: identity.privateKey,
        keyVersion: nextVersion,
        audience: state.audience,
        rows: (currentRows ?? []) as MemberKeyRow[],
      });
      await setOwnedMeta(me, `audience:${convId}`, state.fingerprint);
      return true;
    }
    // Không còn nhánh "return false rồi gửi key cũ": removal/parent drift và
    // lỗi rotate đều chặn encrypt cho tới khi retry thành công.
    throw e;
  }
  await setOwnedMeta(me, `audience:${convId}`, state.fingerprint);
  return true;
}

export const STALE_SENDER_KEY_ERROR =
  "stale_sender_key: Sender key đã đổi — bấm gửi lại để mã hoá bằng khoá hiện tại";

/** Queue cũ không được bay qua rotation/trust gate bằng ciphertext đã encrypt
 *  trước đó. Gọi ngay trước INSERT outbox, sau fresh audience + TOFU check. */
export async function assertOutboxSenderKeyCurrent(
  convId: string,
  keyVersion: number,
): Promise<void> {
  await syncAudienceIfNeeded(convId);
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Chưa đăng nhập");
  const { data: current, error } = await supabase
    .from("conversation_member_keys")
    .select("key_version")
    .eq("conversation_id", convId)
    .eq("owner_id", user.id)
    .eq("audience_id", user.id)
    .order("key_version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!current || (current.key_version as number) !== keyVersion) {
    throw Object.assign(new Error(STALE_SENDER_KEY_ERROR), {
      code: "stale_sender_key",
    });
  }
}

/**
 * Audience backfill — wrap sender key của TÔI (mọi conv × key_version hiện có
 * self-wrap row) cho desired-audience còn thiếu row, khi audience đổi SAU khi
 * key đã tồn tại (M5-B — generalize của syncParentAudience cũ):
 *  - member join conv muộn, hoặc member đã join nhưng enroll
 *    identity_public_key muộn (listConvAudience skip người chưa publish);
 *  - parent join/link family sau khi con đã chat (oversight).
 *
 * Backfill bù các version lịch sử sau late-enroll/approval. Chỉ client OWNER
 * làm được: cần identity.priv (ECDH với audience_pub) + sender key (self-wrap
 * row). Mỗi peer phải có pin verified + history approval; changed/unverified
 * chỉ tạo request, không bao giờ được wrap lịch sử.
 *
 * Backfill ≠ rotate: giữ nguyên key_version → member/parent mới đọc được CẢ
 * HISTORY của owner (quyết định sản phẩm — docs/crypto.md §Sender keys;
 * nhất quán parent oversight). Member bị kick vẫn mất tin mới nhờ rotate.
 *
 * Audience không đổi key: upsert DO NOTHING trên PK để giữ multi-device wraps.
 * Key transition đã verify + approve lại: REPLACE đúng row để public key mới
 * thực sự recover được history. Completion là owner-scoped và bind owner UID,
 * key_versions + audience public-key fingerprints; bất kỳ lỗi unwrap/write nào
 * cũng không được ghi completion. (Meta global 'parent_audience' cũ xoá khi gặp.)
 */
export async function syncAudienceBackfill(): Promise<boolean> {
  const identity = useUnlockStore.getState().identityKey;
  if (!identity?.privateKey) return false;
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  const me = user.id;

  // Inventory: mọi (conv, key_version) tôi có self-wrap row — cmk_select chỉ
  // cho đọc audience=self nên đây là toàn bộ phần đọc được, đủ để backfill.
  const { data: selfRows, error: invErr } = await supabase
    .from("conversation_member_keys")
    .select("conversation_id, key_version, wrapped_key, iv")
    .eq("owner_id", me)
    .eq("audience_id", me);
  if (invErr) throw invErr;
  if (!selfRows?.length) return false;

  const { getOwnedMeta, setOwnedMeta, db } = await import("@/lib/db");
  void db.meta.delete("parent_audience").catch(() => {}); // meta cũ — xoá khi gặp

  const convIds = [...new Set(selfRows.map((r) => r.conversation_id as string))];
  const rowsByConv = new Map<string, typeof selfRows>();
  for (const r of selfRows) {
    const cid = r.conversation_id as string;
    const arr = rowsByConv.get(cid) ?? [];
    arr.push(r);
    rowsByConv.set(cid, arr);
  }

  // Member list mọi conv — 1 query. RLS tự lọc theo quyền đọc: conv đã leave
  // → không trả rows → desired coalesce về {self}+parents (vẫn backfill
  // oversight cho history conv cũ).
  const { data: memberRows, error: memErr } = await supabase
    .from("conversation_members")
    .select("conversation_id, user_id")
    .in("conversation_id", convIds);
  if (memErr) throw memErr;

  // Parents nếu tôi là child (oversight) — cùng pattern listConvAudience.
  const { data: myChildRows, error: childErr } = await supabase
    .from("family_members")
    .select("family_id")
    .eq("user_id", me)
    .eq("role", "child");
  if (childErr) throw childErr;
  const familyIds = (myChildRows ?? []).map((r) => r.family_id as string);
  const parentIds = new Set<string>();
  if (familyIds.length) {
    const { data: parents, error: parentErr } = await supabase
      .from("family_members")
      .select("user_id")
      .in("family_id", familyIds)
      .in("role", ["dad", "mom"]);
    if (parentErr) throw parentErr;
    for (const p of parents ?? []) parentIds.add(p.user_id as string);
  }

  // Desired audience per conv = members + self + parents.
  const desiredByConv = new Map<string, Set<string>>();
  for (const cid of convIds) desiredByConv.set(cid, new Set([me, ...parentIds]));
  for (const m of memberRows ?? []) {
    desiredByConv.get(m.conversation_id as string)?.add(m.user_id as string);
  }

  // Chỉ uid ĐÃ publish pubkey mới wrap được — batch 1 query (profiles_select
  // authenticated). Chưa enroll → vắng khỏi desired → fingerprint đổi khi họ
  // enroll → unlock sau wrap bù.
  const uids = new Set<string>();
  for (const s of desiredByConv.values()) for (const id of s) uids.add(id);
  const { data: profs, error: pErr } = await supabase
    .from("profiles")
    .select("id, identity_public_key")
    .in("id", [...uids]);
  if (pErr) throw pErr;
  const pubByUid = new Map<string, IdentityPublicJwk>();
  for (const p of profs ?? []) {
    const jwk = p.identity_public_key as IdentityPublicJwk | null;
    if (jwk) pubByUid.set(p.id as string, jwk);
  }
  // Pubkey mình trong memory authoritative hơn profiles (lag sau keygen) —
  // như ensureMySenderKey.
  const myPub =
    identity.publicKey ??
    pubByUid.get(me) ??
    (await fetchPublicKey(supabase, me));

  let anyNew = false;
  for (const cid of convIds) {
    const desired = desiredByConv.get(cid);
    if (!desired) continue;
    const audience: AudienceMember[] = [];
    const replaceAudienceIds = new Set<string>();
    for (const uid of desired) {
      if (uid === me) {
        audience.push({ userId: uid, publicKey: myPub });
        continue;
      }
      const pub = pubByUid.get(uid);
      if (!pub) continue;
      const pin = await observePeerPublicKey(me, uid, pub);
      if (!canBackfillWithPeerPin(pin, cid)) {
        // Không throw với first-seen/unverified: đây là migration path. Ghi
        // request để info UI xác minh + duyệt, rồi mới wrap bất kỳ history nào.
        await requestPeerHistory(me, uid, cid);
        continue;
      }
      if (shouldReplaceHistoryWraps(pin)) replaceAudienceIds.add(uid);
      pubkeyCache.set(uid, pub);
      audience.push({ userId: uid, publicKey: pub });
    }
    const metaKey = `audience_wrap:${cid}`;
    try {
      const convRows = rowsByConv.get(cid) ?? [];
      const fingerprint = await audienceBackfillFingerprint({
        ownerUid: me,
        convId: cid,
        audience,
        keyVersions: convRows.map((row) => row.key_version as number),
      });
      // Không fallback meta global: completion của account khác không được
      // quyết định skip cho owner này.
      if ((await getOwnedMeta(me, metaKey)) === fingerprint) continue;

      const rows: MemberKeyRow[] = [];
      let complete = true;
      for (const r of convRows) {
        const version = r.key_version as number;
        let raw: Uint8Array;
        try {
          raw = await unwrapKey(
            identity.privateKey,
            myPub,
            pgByteaToBytes(r.wrapped_key as string),
            pgByteaToBytes(r.iv as string),
            cid,
            SENDER_KEY_INFO,
          );
        } catch {
          // Vẫn wrap các version recover được, nhưng tuyệt đối không ghi
          // completion để version lỗi không bị đánh dấu là đồng bộ xong.
          complete = false;
          continue;
        }
        for (const a of audience) {
          if (a.userId === me) continue; // self-wrap row đã có theo định nghĩa
          const { wrappedKey, iv } = await wrapKey(
            identity.privateKey,
            a.publicKey,
            raw,
            cid,
            SENDER_KEY_INFO,
          );
          rows.push({
            conversation_id: cid,
            owner_id: me,
            audience_id: a.userId,
            key_version: version,
            wrapped_key: bytesToPgBytea(wrappedKey),
            iv: bytesToPgBytea(iv),
          });
        }
      }

      const { insertRows, replaceRows } = partitionAudienceBackfillRows(
        rows,
        replaceAudienceIds,
      );
      if (replaceRows.length) {
        // Chỉ key transition đã verify + approve lại mới được UPDATE/REPLACE;
        // không giữ wrap public key cũ bằng ignoreDuplicates.
        const { error } = await supabase
          .from("conversation_member_keys")
          .upsert(replaceRows, {
            onConflict: "conversation_id,owner_id,audience_id,key_version",
            ignoreDuplicates: false,
          });
        if (error) throw error;
        anyNew = true;
      }
      if (insertRows.length) {
        const { error } = await supabase
          .from("conversation_member_keys")
          .upsert(insertRows, {
            onConflict: "conversation_id,owner_id,audience_id,key_version",
            ignoreDuplicates: true,
          });
        if (error) throw error;
        anyNew = true;
      }
      if (complete) await setOwnedMeta(me, metaKey, fingerprint);
    } catch (e) {
      // Conv này fail → không ghi fingerprint → retry lần unlock sau.
      console.warn(`[sender-key] audience backfill conv=${cid} failed:`, e);
    }
  }
  return anyNew;
}
