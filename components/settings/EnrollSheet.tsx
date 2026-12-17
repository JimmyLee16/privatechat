"use client";

// EnrollSheet — đăng ký lại sinh trắc học (WebAuthn PRF) trên thiết bị hiện
// tại, mở từ /settings. Khác EnrollFace trong register flow (keygen vừa xong,
// privateKey còn extractable): ở đây identity trong unlockStore thường đã
// non-extractable (unwrapIdentity import với extractable:false) hoặc chưa
// unlock — mà enrollBiometric/enrollPassphrase cần exportPrivateKeyPkcs8 →
// phải "recover": unwrap lại wrapped blob (assertion hoặc passphrase) rồi
// re-import privateKey extractable, xong mới bọc lại được.
//
// L9 INVARIANT: unlock store CHỈ giữ privateKey non-extractable — pair
// extractable từ recover sống trong hook state của useWrappableIdentity
// (resetWrappable sau khi wrap/enroll xong + wipe khi lock).
//
// Helpers recover + gate dùng chung với BackupSheet (cùng batch, export từ
// file này): recoverIdentityViaBiometric / recoverIdentityViaPassphrase /
// applyPassphraseBackup / fetchBackupStatus / useWrappableIdentity /
// WrapGateBody. Logic mirror use-unlock.ts nhưng trả pair EXTRACTABLE +
// backup ticket (per-credential rows: route PUT chặn MỌI ghi khi đã có bất
// kỳ prf row nào mà không mang ticket — ticket chứng minh quyền ghi thêm/
// sửa backup row). PRF helpers chung ở @/lib/keys/prf.

import { useCallback, useEffect, useRef, useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { createClient } from "@/lib/supabase/client";
import { useUnlock } from "@/lib/hooks/use-unlock";
import { useUnlockStore } from "@/lib/stores/unlock";
import {
  deriveKekFromPassphrase,
  deriveKekFromPrf,
  loadWrappedKey,
  newKdfSalt,
  saveWrappedKey,
  unwrapWithKek,
  wrapWithKek,
  type StoredKeyBlob,
} from "@/lib/crypto/keystore";
import {
  encodeBackupPlaintext,
  exportPrivateKeyPkcs8,
  exportPublicKeyJwk,
  importPrivateKeyPkcs8,
  importPublicKeyJwk,
  KeyMismatchError,
  parseBackupIdentity,
  publicKeyFingerprint,
  samePublicKey,
  type IdentityPublicJwk,
  type ParsedBackupIdentity,
} from "@/lib/crypto/identity";
import { base64UrlToBytes, bytesToBase64Url } from "@/lib/crypto/encoding";
import { publishIdentityKey } from "@/lib/crypto/identity-publisher";
import {
  decodePrfEval,
  extractPrfOutput,
  sanitizeAssertion,
} from "@/lib/keys/prf";
import { Sheet } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { PassphraseSheet } from "@/components/auth/PassphraseSheet";
import { showToast } from "@/lib/push/toast";

// ================= shared helpers (BackupSheet import) =================

export type RecoverFail =
  | "cancelled" // user bỏ prompt — không phải lỗi
  | "need-passphrase" // blob là passphrase-wrap → phải mở bằng mật khẩu khoá
  | "biometric-required" // blob là prf-wrap → passphrase không mở được
  | "bad-passphrase"
  | "no-backup"
  | "no-prf"
  | "key-mismatch" // H1: cặp priv/pub trong blob lệch nhau → fail-closed
  | "error";

export type RecoverResult =
  | { ok: true; pair: CryptoKeyPair; ticket: string | null }
  | { ok: false; reason: RecoverFail; message?: string };

export type ApplyBackupResult =
  | { ok: true }
  | { ok: false; reason: "error" | "reauth-required"; message: string };

/** Text tiếng Việt cho RecoverFail — dùng chung cả 2 sheet. */
export function recoverReasonText(reason: RecoverFail): string {
  switch (reason) {
    case "need-passphrase":
      return "Khoá của bạn đang bọc bằng mật khẩu khoá";
    case "biometric-required":
      return "Khoá được bọc bằng sinh trắc học — mở bằng Face ID/Touch ID";
    case "bad-passphrase":
      return "Mật khẩu khoá không đúng";
    case "no-backup":
      return "Không tìm thấy bản sao khoá";
    case "no-prf":
      return "Thiết bị không hỗ trợ sinh trắc học (PRF)";
    case "key-mismatch":
      return "Phát hiện khoá không nhất quán — liên hệ hỗ trợ";
    default:
      return "Có lỗi xảy ra — thử lại";
  }
}

async function getSessionUserId(): Promise<string | null> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user?.id ?? null;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw Object.assign(new Error(data.error ?? res.statusText), {
      status: res.status,
    });
  }
  return data;
}

interface RemoteBackup {
  encrypted_private_key: string;
  iv: string;
  wrap_method: "webauthn_prf" | "passphrase";
  kdf_salt: string | null;
  credential_id: string | null;
}

export type RemoteBackupResult =
  | { status: "ok"; blob: StoredKeyBlob }
  | { status: "assertion_required" | "none" | "error"; message?: string };

/** GET /api/keys/backup → normalize sang StoredKeyBlob (không lưu — caller quyết). */
export async function fetchRemoteBackup(
  userId: string,
  ticket: string | null,
): Promise<RemoteBackupResult> {
  let res: Response;
  try {
    res = await fetch("/api/keys/backup", {
      headers: ticket ? { "x-backup-ticket": ticket } : {},
    });
  } catch {
    return { status: "error", message: "offline" };
  }
  if (res.status === 404) return { status: "none" };
  const data = (await res.json().catch(() => ({}))) as RemoteBackup & {
    error?: string;
  };
  if (res.status === 403) {
    return { status: "assertion_required", message: data.error };
  }
  if (!res.ok) return { status: "error", message: data.error ?? res.statusText };
  return {
    status: "ok",
    blob: {
      userId,
      encryptedPrivateKey: base64UrlToBytes(data.encrypted_private_key)
        .buffer as ArrayBuffer,
      iv: base64UrlToBytes(data.iv).buffer as ArrayBuffer,
      wrapMethod: data.wrap_method,
      kdfSalt: data.kdf_salt
        ? (base64UrlToBytes(data.kdf_salt).buffer as ArrayBuffer)
        : (new Uint8Array(0).buffer as ArrayBuffer),
      // '' sentinel (passphrase row) → undefined ("không credential").
      credentialId: data.credential_id || undefined,
      updatedAt: Date.now(),
    },
  };
}

/** Trạng thái sao lưu cho BackupSheet — session auth, không cần ticket. */
export interface BackupStatus {
  /** Có ≥1 backup row bọc PRF (per-credential: mỗi thiết bị 1 row). */
  prf: boolean;
  /** Có passphrase row (sentinel credential_id=''). */
  passphrase: boolean;
  /** Số credential đang có backup row PRF. */
  prf_count: number;
}

/**
 * GET /api/keys/backup?status=1 → {methods, prf_count}. Endpoint cũ chưa
 * deploy ?status=1 thì bỏ qua query param → trả row/403/404 như GET thường —
 * fallback đoán như cũ (TODO: bỏ fallback khi server chắc chắn mới).
 */
export async function fetchBackupStatus(): Promise<BackupStatus | "error"> {
  try {
    const res = await fetch("/api/keys/backup?status=1");
    const d = (await res.json().catch(() => ({}))) as {
      methods?: string[];
      prf_count?: number;
      wrap_method?: string;
    };
    if (res.ok && Array.isArray(d.methods)) {
      const prf = d.methods.includes("webauthn_prf");
      return {
        prf,
        passphrase: d.methods.includes("passphrase"),
        prf_count:
          typeof d.prf_count === "number" ? d.prf_count : prf ? 1 : 0,
      };
    }
    // --- fallback server cũ (single-row) ---
    if (res.status === 404) {
      return { prf: false, passphrase: false, prf_count: 0 };
    }
    // 403 assertion_required → chỉ có prf row (ticket-gated, không đọc được).
    if (res.status === 403) {
      return { prf: true, passphrase: false, prf_count: 1 };
    }
    if (!res.ok) return "error";
    if (d.wrap_method === "webauthn_prf") {
      return { prf: true, passphrase: false, prf_count: 1 };
    }
    if (d.wrap_method === "passphrase") {
      return { prf: false, passphrase: true, prf_count: 0 };
    }
    return "error";
  } catch {
    return "error";
  }
}

/**
 * H1: sau khi unwrap, so pub đã-verify (trong blob) với
 * profiles.identity_public_key. Mismatch = dấu key-swap đã xảy ra trên
 * server → re-publish pub THẬT (từ blob) + cảnh báo user có cấu trúc.
 */
async function checkAndRepublishServerPub(
  userId: string,
  blobPub: IdentityPublicJwk,
): Promise<void> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("identity_public_key")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  const serverJwk = data?.identity_public_key as
    | IdentityPublicJwk
    | undefined;
  if (serverJwk?.x && samePublicKey(serverJwk, blobPub)) return;
  await publishIdentityKey(await importPublicKeyJwk(blobPub));
  console.warn(
    "[recover] identity_public_key trên server lệch blob — đã khôi phục",
    { userId },
  );
  showToast(
    "Đã phát hiện và khắc phục khoá không nhất quán trên máy chủ",
    "⚠️",
  );
}

/**
 * Unwrap → parse + verify blob (H1): v2 JSON {v:2, priv, pub} (mismatch →
 * KeyMismatchError), v1 legacy raw pkcs8 → pub derive từ priv. Trả pair với
 * privateKey extractable (re-wrap được) + pub đã-verify.
 */
async function recoverParsedIdentity(
  kek: CryptoKey,
  blob: StoredKeyBlob,
): Promise<ParsedBackupIdentity> {
  const plaintext = await unwrapWithKek(
    kek,
    blob.encryptedPrivateKey,
    blob.iv,
  );
  return parseBackupIdentity(plaintext);
}

/**
 * L9: private key EXTRACTABLE chỉ được sống trong scope thao tác wrap/export
 * — unlock store phải giữ bản NON-EXTRACTABLE (invariant
 * `lib/stores/unlock.ts`: identityKey non-extractable). Re-import cùng pkcs8
 * với extractable:false (WebCrypto cho phép, không cần export lại).
 */
async function nonExtractablePair(
  pkcs8: Uint8Array | ArrayBuffer,
  publicKey: CryptoKey,
): Promise<CryptoKeyPair> {
  const privateKey = await importPrivateKeyPkcs8(pkcs8, {
    extractable: false,
  });
  return { privateKey, publicKey };
}

/**
 * Assertion ceremony → unwrap blob → pair có privateKey EXTRACTABLE +
 * backup ticket (đủ quyền PUT đổi wrap_method trong 5'). Đồng thời unlock
 * session luôn (pair này là khoá định danh đúng).
 */
export async function recoverIdentityViaBiometric(): Promise<RecoverResult> {
  try {
    const userId = await getSessionUserId();
    if (!userId)
      return { ok: false, reason: "error", message: "Chưa đăng nhập" };

    const local = await loadWrappedKey(userId).catch(() => null);
    // KHÔNG early-return khi local là passphrase-wrap: per-credential rows cho
    // phép passphrase row song song prf rows — server có thể vẫn có kênh
    // sinh trắc học. Quyết định sau khi đọc unlock/options bên dưới.

    // Options: challenge mới + allowCredentials bind credential đã wrap blob.
    let optRes: {
      options: PublicKeyCredentialRequestOptionsJSON;
      hasBackup: boolean;
      wrapMethod: string | null;
      /** Credential server bound vào allowCredentials (nếu có). */
      boundCredentialId?: string | null;
      /** Creds có prf backup row — >1 & chưa bind → server không inject eval. */
      prfCredentials?: string[];
    };
    try {
      optRes = await postJson("/api/webauthn/unlock/options", {
        credentialId: local?.credentialId ?? undefined,
      });
    } catch (e) {
      const st = (e as { status?: number }).status;
      // Không có credential nào → tài khoản passphrase-only.
      if (st === 404) {
        return { ok: false, reason: "need-passphrase" };
      }
      // Cred ghi trong blob local đã bị revoke → "unknown credential" —
      // thử lại không bind rồi chọn từ prfCredentials bên dưới.
      if (st === 400 && local?.credentialId) {
        optRes = await postJson("/api/webauthn/unlock/options", {});
      } else {
        throw e;
      }
    }

    // >1 prf backup row và chưa bind credential → server trả prfCredentials
    // KHÔNG inject eval (mỗi cred 1 salt riêng) → chọn 1 cred (ưu tiên cred
    // của blob local) rồi re-POST bind để nhận đúng salt.
    const prfExt0 = optRes.options.extensions?.prf;
    const prfCreds = optRes.prfCredentials ?? [];
    if (!prfExt0?.eval && !prfExt0?.evalByCredential && prfCreds.length > 0) {
      const pick =
        local?.credentialId && prfCreds.includes(local.credentialId)
          ? local.credentialId
          : prfCreds[0];
      optRes = await postJson("/api/webauthn/unlock/options", {
        credentialId: pick,
      });
    }

    // Server không còn prf row nào → đường passphrase, TRỪ khi local còn
    // blob prf-wrap (cred sống trong authenticator vẫn unwrap được offline —
    // inject salt local bên dưới).
    if (
      optRes.wrapMethod !== "webauthn_prf" &&
      local?.wrapMethod !== "webauthn_prf"
    ) {
      if (!optRes.hasBackup) return { ok: false, reason: "no-backup" };
      return { ok: false, reason: "need-passphrase" };
    }

    // PRF eval: local blob có salt riêng ghi lúc enroll — override eval chỉ khi
    // credential sẽ assert CÓ THỂ là cred của blob local (bound đúng cred đó,
    // hoặc không bound gì — khi server không còn prf row thì local salt là cơ
    // hội duy nhất unwrap blob local). Bound cred khác → giữ salt server đã
    // inject cho cred đó (inject salt local sẽ sai).
    const boundCred = optRes.boundCredentialId ?? null;
    const localSalt =
      local?.wrapMethod === "webauthn_prf" &&
      local.kdfSalt.byteLength > 0 &&
      (!boundCred || boundCred === local.credentialId)
        ? new Uint8Array(local.kdfSalt)
        : null;
    const serverPrf = optRes.options.extensions?.prf;
    const options: PublicKeyCredentialRequestOptionsJSON = localSalt
      ? {
          ...optRes.options,
          extensions: {
            ...optRes.options.extensions,
            prf: {
              ...serverPrf,
              eval: { first: localSalt },
              ...(serverPrf?.evalByCredential && local?.credentialId
                ? {
                    evalByCredential: {
                      ...serverPrf.evalByCredential,
                      [local.credentialId]: { first: localSalt },
                    },
                  }
                : {}),
            },
          },
        }
      : optRes.options;

    const assertion = await startAuthentication({
      optionsJSON: decodePrfEval(options),
    });
    const prfOutput = extractPrfOutput(assertion);
    if (!prfOutput) return { ok: false, reason: "no-prf" };

    // Ticket cho GET/PUT backup — verify fail vẫn unwrap được local blob.
    // Per-credential: ticket mang credential vừa assert → GET trả row của cred đó.
    let ticket: string | null = null;
    try {
      const v = await postJson<{ ticket: string }>(
        "/api/webauthn/unlock/verify",
        { assertion: sanitizeAssertion(assertion) },
      );
      ticket = v.ticket;
    } catch {
      ticket = null;
    }

    let blob = local;
    // Assertion có thể đến từ credential KHÁC local blob (user chọn cred khác
    // trong allowCredentials) → ưu tiên row server gắn credential vừa assert
    // (ticket mang cred). Local blob passphrase-wrap cũng xem là stale: cred
    // vừa assert có thể có prf row riêng trên server.
    const localStale =
      !!blob &&
      (blob.wrapMethod === "webauthn_prf"
        ? !!blob.credentialId && blob.credentialId !== assertion.id
        : true);
    if (ticket && (!blob || localStale)) {
      const remote = await fetchRemoteBackup(userId, ticket);
      if (remote.status === "ok") blob = remote.blob;
    }
    if (!blob) {
      return {
        ok: false,
        reason: "no-backup",
        message: "Không lấy được bản sao khoá",
      };
    }
    // Remote trả row passphrase (cred assert không có prf row) → đường pw.
    if (blob.wrapMethod !== "webauthn_prf") {
      return { ok: false, reason: "need-passphrase" };
    }

    const kek = await deriveKekFromPrf(prfOutput);
    let parsed: ParsedBackupIdentity;
    try {
      parsed = await recoverParsedIdentity(kek, blob);
    } catch (e) {
      if (e instanceof KeyMismatchError) {
        // H1 fail-closed — không unlock, không publish với cặp key lệch.
        return {
          ok: false,
          reason: "key-mismatch",
          message: "Phát hiện khoá không nhất quán — liên hệ hỗ trợ",
        };
      }
      return {
        ok: false,
        reason: "error",
        message: "Không mở được khoá — credential không khớp",
      };
    }
    const privateKey = await importPrivateKeyPkcs8(parsed.priv, {
      extractable: true,
    });
    const publicKey = await importPublicKeyJwk(parsed.pub);
    const pair = { privateKey, publicKey };

    // H1: pub trong blob là nguồn chân lý — server lệch thì re-publish.
    await checkAndRepublishServerPub(userId, parsed.pub);

    // Cache blob server về IndexedDB cho unlock offline lần sau — kể cả khi
    // credential vừa assert khác credential của blob local cũ (ghi đè blob
    // của cred đã revoke/lạc bằng row đúng cred đang dùng).
    if (blob !== local) {
      await saveWrappedKey({
        ...blob,
        publicKeyJwk: await exportPublicKeyJwk(publicKey),
      }).catch(() => {});
    }

    // L9: store giữ pair NON-EXTRACTABLE; `pair` trả về (extractable) chỉ
    // phục vụ wrap/export ngay trong sheet session của caller.
    useUnlockStore
      .getState()
      .unlock(await nonExtractablePair(parsed.priv, publicKey), userId);
    return { ok: true, pair, ticket };
  } catch (e) {
    const name = (e as { name?: string })?.name ?? "";
    if (name === "NotAllowedError" || name === "AbortError") {
      return { ok: false, reason: "cancelled" };
    }
    return { ok: false, reason: "error", message: (e as Error).message };
  }
}

/** Passphrase → unwrap blob (local hoặc server) → pair extractable + unlock. */
export async function recoverIdentityViaPassphrase(
  passphrase: string,
): Promise<RecoverResult> {
  try {
    const userId = await getSessionUserId();
    if (!userId)
      return { ok: false, reason: "error", message: "Chưa đăng nhập" };

    let blob = await loadWrappedKey(userId).catch(() => null);
    let fromServer = false;
    if (!blob || blob.wrapMethod !== "passphrase") {
      // Local trống hoặc đang là prf — thử backup server (passphrase-wrap đọc
      // được bằng session, không cần ticket).
      const remote = await fetchRemoteBackup(userId, null);
      if (remote.status !== "ok") {
        if (remote.status === "assertion_required") {
          return { ok: false, reason: "biometric-required" };
        }
        if (remote.status === "none") {
          return { ok: false, reason: "no-backup" };
        }
        return { ok: false, reason: "error", message: remote.message };
      }
      blob = remote.blob;
      fromServer = true;
    }
    if (blob.wrapMethod !== "passphrase") {
      return { ok: false, reason: "biometric-required" };
    }

    const kek = await deriveKekFromPassphrase(passphrase, blob.kdfSalt);
    let parsed: ParsedBackupIdentity;
    try {
      parsed = await recoverParsedIdentity(kek, blob);
    } catch (e) {
      if (e instanceof KeyMismatchError) {
        return {
          ok: false,
          reason: "key-mismatch",
          message: "Phát hiện khoá không nhất quán — liên hệ hỗ trợ",
        };
      }
      return { ok: false, reason: "bad-passphrase" };
    }
    const privateKey = await importPrivateKeyPkcs8(parsed.priv, {
      extractable: true,
    });
    const publicKey = await importPublicKeyJwk(parsed.pub);
    const pair = { privateKey, publicKey };

    // H1: pub trong blob là nguồn chân lý — server lệch thì re-publish.
    await checkAndRepublishServerPub(userId, parsed.pub);

    if (fromServer) {
      await saveWrappedKey({
        ...blob,
        publicKeyJwk: await exportPublicKeyJwk(publicKey),
      }).catch(() => {});
    }
    // L9: store giữ pair NON-EXTRACTABLE (xem note ở recoverIdentityViaBiometric).
    useUnlockStore
      .getState()
      .unlock(await nonExtractablePair(parsed.priv, publicKey), userId);
    return { ok: true, pair, ticket: null };
  } catch (e) {
    return { ok: false, reason: "error", message: (e as Error).message };
  }
}

/**
 * Wrap identity bằng passphrase → PUT /api/keys/backup (+ ticket nếu có).
 * Per-credential rows: passphrase là row riêng (sentinel credential_id=''),
 * THÊM kênh dự phòng chứ không ghi đè prf rows.
 * H2: server yêu cầu ticket (assertion vừa verify) HOẶC password re-auth
 * (accountPassword — mật khẩu đăng nhập, verify server-side, không log).
 * Thiếu cả hai → reason "reauth-required" → PassphraseSheet prompt inline.
 */
export async function applyPassphraseBackup(
  identity: CryptoKeyPair,
  passphrase: string,
  ticket: string | null,
  accountPassword?: string,
): Promise<ApplyBackupResult> {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return { ok: false, reason: "error", message: "Chưa đăng nhập" };
    }

    const salt = newKdfSalt();
    const kek = await deriveKekFromPassphrase(passphrase, salt);
    // H1: blob v2 — plaintext JSON {v:2, priv, pub} (pub kèm priv).
    const pkcs8 = await exportPrivateKeyPkcs8(identity.privateKey);
    const publicKeyJwk = await exportPublicKeyJwk(identity.publicKey);
    const { blob, iv } = await wrapWithKek(
      kek,
      encodeBackupPlaintext(pkcs8, publicKeyJwk),
    );

    const res = await fetch("/api/keys/backup", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        encrypted_private_key: bytesToBase64Url(blob),
        iv: bytesToBase64Url(iv),
        wrap_method: "passphrase",
        kdf_salt: bytesToBase64Url(salt),
        credential_id: "", // sentinel: passphrase row không gắn credential
        ...(ticket ? { ticket } : {}),
        ...(accountPassword !== undefined
          ? { password: accountPassword }
          : {}),
      }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (d.error === "reauth-required") {
        return {
          ok: false,
          reason: "reauth-required",
          message: "Xác nhận mật khẩu đăng nhập để lưu bản sao khoá",
        };
      }
      if (d.error === "assertion_required") {
        return {
          ok: false,
          reason: "error",
          message: "Cần xác thực sinh trắc học để thêm mật khẩu khoá — thử lại",
        };
      }
      return {
        ok: false,
        reason: "error",
        message: d.error ?? "Sao lưu thất bại",
      };
    }

    await saveWrappedKey({
      userId,
      encryptedPrivateKey: blob,
      iv,
      wrapMethod: "passphrase",
      kdfSalt: salt.buffer as ArrayBuffer,
      publicKeyJwk,
      updatedAt: Date.now(),
    }).catch(() => {});
    await publishIdentityKey(identity.publicKey);
    // L9: wrap/backup xong → store giữ bản non-extractable (pkcs8 đã export
    // ở trên, tái dùng — không cần export lại từ identity).
    useUnlockStore
      .getState()
      .unlock(await nonExtractablePair(pkcs8, identity.publicKey), userId);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: "error", message: (e as Error).message };
  }
}

/** Label thiết bị ngắn cho credential (giống lib/push/subscribe deviceLabel). */
function guessDeviceLabel(): string {
  if (typeof navigator === "undefined") return "Thiết bị";
  const ua = navigator.userAgent;
  const os = /iphone|ipad|ipod/i.test(ua)
    ? "iOS"
    : /android/i.test(ua)
      ? "Android"
      : /windows/i.test(ua)
        ? "Windows"
        : /mac os x/i.test(ua)
          ? "macOS"
          : /linux/i.test(ua)
            ? "Linux"
            : "Thiết bị";
  const browser = /edg\//i.test(ua)
    ? "Edge"
    : /chrome|crios/i.test(ua)
      ? "Chrome"
      : /safari/i.test(ua)
        ? "Safari"
        : /firefox|fxios/i.test(ua)
          ? "Firefox"
          : "Browser";
  return `${os} · ${browser}`;
}

// ---------------- useWrappableIdentity + WrapGateBody ----------------

export interface WrappableIdentityApi {
  /** Pair với privateKey extractable — sẵn sàng bọc lại (null → cần gate).
   *  L9: pair này sống trong STATE của hook (không phải unlock store — store
   *  chỉ giữ non-extractable); caller nên resetWrappable() khi xong việc. */
  wrappable: CryptoKeyPair | null;
  /** Backup ticket nếu vừa chạy assertion (dùng cho PUT đổi wrap_method). */
  ticket: string | null;
  busy: "bio" | "pw" | null;
  error: string | null;
  /** Blob là passphrase-wrap → bắt buộc nhập mật khẩu khoá. */
  needsPassphrase: boolean;
  recoverBio: () => Promise<RecoverResult>;
  recoverPassphrase: (pw: string) => Promise<RecoverResult>;
  clearError: () => void;
  /** Bỏ pair extractable đã recover (sau khi wrap xong / sheet mở lại). */
  resetWrappable: () => void;
}

export function useWrappableIdentity(): WrappableIdentityApi {
  const identity = useUnlockStore((s) => s.identityKey);
  const [ticket, setTicket] = useState<string | null>(null);
  const [busy, setBusy] = useState<"bio" | "pw" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsPassphrase, setNeedsPassphrase] = useState(false);
  // L9: pair extractable từ recover — hook state (sheet session), KHÔNG
  // phải unlock store. lock() phải purge cả reference này (subscribe dưới).
  const [recovered, setRecovered] = useState<CryptoKeyPair | null>(null);

  const wrappable =
    recovered ??
    (identity?.privateKey.extractable === true ? identity : null);

  // lock() → purge pair extractable khỏi hook state cùng lúc store wipe.
  useEffect(
    () =>
      useUnlockStore.subscribe((s) => {
        if (!s.isUnlocked) setRecovered(null);
      }),
    [],
  );

  const recoverBio = useCallback(async (): Promise<RecoverResult> => {
    setBusy("bio");
    setError(null);
    try {
      const r = await recoverIdentityViaBiometric();
      if (r.ok) {
        setTicket(r.ticket);
        setRecovered(r.pair);
        setNeedsPassphrase(false);
      } else if (r.reason === "need-passphrase") {
        setNeedsPassphrase(true);
      } else if (r.reason !== "cancelled") {
        setError(r.message ?? recoverReasonText(r.reason));
      }
      return r;
    } finally {
      setBusy(null);
    }
  }, []);

  const recoverPassphrase = useCallback(
    async (pw: string): Promise<RecoverResult> => {
      setBusy("pw");
      setError(null);
      try {
        const r = await recoverIdentityViaPassphrase(pw);
        if (r.ok) {
          setTicket(null);
          setRecovered(r.pair);
        } else if (r.reason === "biometric-required") {
          setNeedsPassphrase(false);
          setError(recoverReasonText(r.reason));
        } else if (r.reason !== "cancelled") {
          setError(r.message ?? recoverReasonText(r.reason));
        }
        return r;
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  return {
    wrappable,
    ticket,
    busy,
    error,
    needsPassphrase,
    recoverBio,
    recoverPassphrase,
    clearError: () => setError(null),
    resetWrappable: () => setRecovered(null),
  };
}

/**
 * Gate "Cần mở khoá trước" — identity thiếu hoặc non-extractable → user xác
 * thực (Face ID hoặc mật khẩu khoá) để có pair extractable. onReady gọi sau
 * recover thành công (vd. chain mở PassphraseSheet).
 */
export function WrapGateBody({
  intro,
  api,
  open,
  onReady,
}: {
  intro?: string;
  api: WrappableIdentityApi;
  /** Truyền prop open của sheet cha — reset pw field mỗi lần mở lại. */
  open: boolean;
  onReady?: () => void;
}) {
  const [pw, setPw] = useState("");
  const [showPw, setShowPw] = useState(false);
  const pwVisible = showPw || api.needsPassphrase;

  // Render-phase reset (không setState trong effect — rule set-state-in-effect).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setPw("");
      setShowPw(false);
    }
  }

  return (
    <div className="w-full rounded-2xl border border-line bg-surface-2 p-4 text-left">
      <div className="mb-3 flex items-start gap-2.5">
        <Icon name="lock" size={18} className="mt-0.5 shrink-0 text-accent" />
        <p className="text-[13px] leading-snug font-semibold text-foreground/80">
          {intro ?? "Cần mở khoá mã hoá trước khi tiếp tục."}
        </p>
      </div>

      <Button
        variant="primary"
        size="md"
        full
        loading={api.busy === "bio"}
        disabled={api.busy !== null}
        icon={<Icon name="fingerprint" size={18} />}
        onClick={() =>
          void api.recoverBio().then((r) => {
            if (r.ok) onReady?.();
          })
        }
      >
        {api.busy === "bio" ? "Đang xác thực…" : "Mở bằng sinh trắc học"}
      </Button>

      {pwVisible ? (
        <form
          className="mt-3 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!pw || api.busy !== null) return;
            void api.recoverPassphrase(pw).then((r) => {
              if (r.ok) onReady?.();
            });
          }}
        >
          <input
            type="password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            placeholder="Mật khẩu khoá"
            autoComplete="off"
            className="min-h-[44px] w-full rounded-2xl border border-line bg-surface px-4 py-3 text-base font-medium text-foreground outline-none focus:border-accent"
          />
          <Button
            type="submit"
            variant="surface"
            size="md"
            full
            loading={api.busy === "pw"}
            disabled={api.busy !== null || !pw}
          >
            Mở khoá
          </Button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setShowPw(true)}
          disabled={api.busy !== null}
          className="mt-1 min-h-[44px] w-full rounded-full text-[13px] font-semibold text-accent transition-colors hover:bg-surface"
        >
          Dùng mật khẩu khoá
        </button>
      )}

      {api.error ? (
        <p className="mt-3 rounded-2xl bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-400">
          {api.error}
        </p>
      ) : null}
    </div>
  );
}

// ================= EnrollSheet =================

export function EnrollSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { enrollBiometric, error: hookError, failReason } = useUnlock();
  const w = useWrappableIdentity();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [attempted, setAttempted] = useState(false);
  /** H2: server đòi password re-auth khi enroll thêm credential → prompt inline. */
  const [reauthNeeded, setReauthNeeded] = useState(false);
  const [reauthPw, setReauthPw] = useState("");
  /** H1: fingerprint khóa cá nhân — 2 thiết bị đối chiếu "Mã khoá của bạn". */
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );

  // Reset mỗi lần sheet mở — render-phase adjust (không setState trong effect).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setDone(false);
      setPwOpen(false);
      setAttempted(false);
      setReauthNeeded(false);
      setReauthPw("");
      setFingerprint(null);
      w.clearError();
      w.resetWrappable(); // L9: session mới → bỏ pair extractable session cũ
    }
  }

  // Fingerprint từ public key sẵn có (store/wrappable) — public, an toàn hiển thị.
  useEffect(() => {
    if (!open) return;
    let dead = false;
    void (async () => {
      const pub =
        useUnlockStore.getState().identityKey?.publicKey ??
        w.wrappable?.publicKey;
      if (!pub) return;
      try {
        const fp = await publicKeyFingerprint(pub);
        if (!dead) setFingerprint(fp);
      } catch {
        /* fingerprint là tính năng phụ — bỏ qua khi fail */
      }
    })();
    return () => {
      dead = true;
    };
  }, [open, w.wrappable]);

  /** PassphraseSheet z-[60] < Sheet z-[70] → phải đóng sheet trước khi mở. */
  function openPassphraseSheet() {
    setPwOpen(true);
    onClose();
  }

  function finishSoon() {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(onClose, 1400);
  }

  async function handleEnroll(accountPassword?: string) {
    if (busy || !w.wrappable) return;
    const wrappable = w.wrappable;
    setBusy(true);
    setAttempted(true);
    const res = await enrollBiometric(wrappable, {
      deviceLabel: guessDeviceLabel(),
      ...(accountPassword !== undefined ? { password: accountPassword } : {}),
      // Recover vừa chứng minh quyền với identity + backup hiện có; không chỉ
      // dựa vào số credential để quyết định có cần password hay không.
      ...(w.ticket ? { ticket: w.ticket } : {}),
    });
    setBusy(false);
    if (res.ok) {
      // L9: enrollBiometric (use-unlock) finish() đưa pair extractable vào
      // store — re-import non-extractable để khôi phục invariant, rồi bỏ
      // reference extractable trong hook state (hết nhu cầu export).
      const uid = useUnlockStore.getState().userId;
      if (uid) {
        void exportPrivateKeyPkcs8(wrappable.privateKey)
          .then((pkcs8) => nonExtractablePair(pkcs8, wrappable.publicKey))
          .then((p) => useUnlockStore.getState().unlock(p, uid))
          .catch(() => {});
      }
      w.resetWrappable();
      setDone(true);
      showToast("Đã đăng ký sinh trắc học ✓");
      finishSoon();
    } else if (res.reason === "no-prf" || res.reason === "not-supported") {
      // Thiết bị không hỗ trợ sinh trắc học/PRF → đường mật khẩu khoá.
      openPassphraseSheet();
    } else if (res.reason === "reauth-required") {
      // H2: đã có ≥1 credential → cần xác nhận mật khẩu để thêm khoá mới.
      setReauthNeeded(true);
    }
    // cancelled → không hiện lỗi; error khác → hookError hiện bên dưới
  }

  async function handleSetPassphrase(pw: string, accountPw?: string) {
    if (!w.wrappable) {
      return { ok: false as const, reason: "error" as const };
    }
    const r = await applyPassphraseBackup(w.wrappable, pw, w.ticket, accountPw);
    // L9: applyPassphraseBackup đã unlock non-extractable — bỏ ref extractable.
    if (r.ok) w.resetWrappable();
    return r;
  }

  const errText =
    !done && attempted && failReason !== "cancelled" ? hookError : null;

  return (
    <>
      <Sheet open={open} onClose={onClose} title="Đăng ký sinh trắc học">
        <div className="flex flex-col items-center px-2 pt-1 pb-2 text-center">
          {done ? (
            <>
              <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500/15">
                <Icon name="check" size={40} className="text-emerald-400" />
              </div>
              <h2 className="mb-1.5 text-lg font-extrabold text-foreground">
                Đã đăng ký ✓
              </h2>
              <p className="max-w-xs text-[13px] leading-relaxed font-medium text-foreground/60">
                Từ giờ chỉ cần Face ID / vân tay để mở khoá tin nhắn trên thiết
                bị này.
              </p>
            </>
          ) : (
            <>
              <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-[28px] border border-line bg-surface-2">
                <Icon name="scan-face" size={40} className="text-accent" />
              </div>
              <p className="mb-5 max-w-xs text-[13px] leading-relaxed font-medium text-foreground/60">
                Đăng ký sinh trắc học trên thiết bị này để mở khoá nhanh — khoá
                mã hoá được bọc ngay trên máy, không ai đọc được kể cả máy chủ.
              </p>

              {w.wrappable ? (
                <div className="w-full space-y-1">
                  <Button
                    variant="primary"
                    size="lg"
                    full
                    loading={busy}
                    icon={<Icon name="fingerprint" size={18} />}
                    onClick={() => void handleEnroll()}
                  >
                    {busy ? "Đang thiết lập…" : "Bắt đầu đăng ký"}
                  </Button>
                  <button
                    type="button"
                    onClick={openPassphraseSheet}
                    disabled={busy}
                    className="min-h-[44px] w-full rounded-full text-[13px] font-semibold text-accent transition-colors hover:bg-surface-2 disabled:opacity-60"
                  >
                    Thiết bị không hỗ trợ? Dùng mật khẩu khoá
                  </button>

                  {reauthNeeded ? (
                    <form
                      className="mt-3 space-y-2 rounded-2xl border border-line bg-surface-2 p-4 text-left"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (busy || !reauthPw) return;
                        void handleEnroll(reauthPw);
                      }}
                    >
                      <p className="text-[13px] leading-snug font-semibold text-foreground/80">
                        Xác nhận mật khẩu để thêm khoá mới
                      </p>
                      <input
                        type="password"
                        value={reauthPw}
                        onChange={(e) => setReauthPw(e.target.value)}
                        placeholder="Mật khẩu đăng nhập"
                        autoComplete="current-password"
                        className="min-h-[44px] w-full rounded-2xl border border-line bg-surface px-4 py-3 text-base font-medium text-foreground outline-none focus:border-accent"
                      />
                      <Button
                        type="submit"
                        variant="primary"
                        size="md"
                        full
                        loading={busy}
                        disabled={busy || !reauthPw}
                      >
                        Tiếp tục đăng ký
                      </Button>
                    </form>
                  ) : null}
                </div>
              ) : (
                <WrapGateBody
                  api={w}
                  open={open}
                  intro="Cần mở khoá mã hoá trước khi đăng ký sinh trắc học."
                />
              )}

              {fingerprint ? (
                <div className="mt-4 w-full rounded-2xl border border-line bg-surface-2 p-4 text-left">
                  <p className="mb-1 text-[13px] font-bold text-foreground/80">
                    Mã khoá của bạn
                  </p>
                  <p className="break-all font-mono text-[11px] leading-relaxed font-semibold text-foreground/55">
                    {fingerprint}
                  </p>
                  <p className="mt-1.5 text-[11px] leading-snug font-medium text-foreground/45">
                    Đối chiếu mã này trên 2 thiết bị để chắc chắn không ai
                    giả mạo khoá của bạn.
                  </p>
                </div>
              ) : null}

              {errText ? (
                <p className="mt-3 w-full rounded-2xl bg-red-500/10 px-4 py-2.5 text-left text-sm font-semibold text-red-400">
                  {errText}
                </p>
              ) : null}

              <p className="mt-4 text-[11px] leading-relaxed font-medium text-foreground/40">
                Mỗi thiết bị đăng ký riêng — thiết bị khác có thể cần đăng ký
                lại sau khi bạn thay đổi.
              </p>
            </>
          )}
        </div>
      </Sheet>

      {/* Fallback/đổi sang mật khẩu khoá — EnrollSheet đã onClose (z-order),
          component vẫn mounted theo convention open-prop của parent. */}
      <PassphraseSheet
        open={pwOpen}
        mode="set"
        onClose={() => setPwOpen(false)}
        onSubmit={handleSetPassphrase}
        onSuccess={() => showToast("Đã đặt mật khẩu khoá ✓")}
      />
    </>
  );
}
