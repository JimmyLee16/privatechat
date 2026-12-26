"use client";

// Unlock flow orchestration (docs/crypto.md §WebAuthn/PRF unlock flow):
//   options → startAuthentication (PRF eval) → verify → ticket →
//   blob (IndexedDB || GET /api/keys/backup) → KEK unwrap → unlockStore.
// Enroll (EnrollFace): register/options → startRegistration (+prf eval) →
//   verify → PRF output (create-time, hoặc fallback 1 assertion) → wrap →
//   PUT backup → save keystore → publish pubkey lên profiles.
// SECURITY: private key & PRF output KHÔNG BAO GIỜ đi vào request body —
//   assertion response được strip clientExtensionResults trước khi POST.
// H1: blob v2 = JSON {v:2, priv, pub} — public key lấy từ BLOB (đã verify
//   khớp priv tại parseBackupIdentity), KHÔNG BAO GIỜ tin pub từ server khi
//   unlock; blob v1 legacy (raw pkcs8) → pub derive từ priv.
// H2: enroll trên tài khoản đã có credential / PUT backup không ticket →
//   server đòi step-up (password re-auth) → reason "reauth-required".

import { useCallback, useState } from "react";
import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { useUnlockStore } from "@/lib/stores/unlock";
import { createClient } from "@/lib/supabase/client";
import { showToast } from "@/lib/push/toast";
import {
  deriveKekFromPassphrase,
  deriveKekFromPrf,
  loadWrappedKey,
  newKdfSalt,
  saveWrappedKey,
  unwrapWithKek,
  wrapWithKek,
  type StoredKeyBlob,
  type WrapMethod,
} from "@/lib/crypto/keystore";
import {
  encodeBackupPlaintext,
  exportPrivateKeyPkcs8,
  exportPublicKeyJwk,
  importPrivateKeyPkcs8,
  importPublicKeyJwk,
  KeyMismatchError,
  parseBackupIdentity,
  samePublicKey,
  type IdentityPublicJwk,
} from "@/lib/crypto/identity";
import {
  base64UrlToBytes,
  bytesToBase64Url,
} from "@/lib/crypto/encoding";
import { publishIdentityKey } from "@/lib/crypto/identity-publisher";
import {
  decodePrfEval,
  extractPrfOutput,
  sanitizeAssertion,
  sanitizeAttestation,
} from "@/lib/keys/prf";
import { runShadowMigration } from "@/lib/keys/shadow-migration";
import { initV3Runtime } from "@/lib/messages/v3-runtime-init";

export type UnlockPhase =
  | "idle"
  | "asserting" // đang chờ Face ID/Touch ID prompt
  | "unwrapping" // đang giải mã identity key
  | "unlocked"
  | "error";

export type UnlockFailReason =
  | "cancelled" // user bỏ prompt
  | "no-prf" // authenticator không trả PRF output
  | "passphrase-required" // backup là passphrase-wrap → mở bằng passphrase
  | "biometric-required" // backup là prf-wrap → passphrase không mở được
  | "no-backup"
  | "bad-passphrase"
  | "not-supported"
  | "key-mismatch" // H1: priv trong blob không khớp pub kèm theo → fail-closed
  | "reauth-required" // H2: thao tác cần ticket/password (stolen-session gate)
  | "error";

export type UnlockResult = { ok: true } | { ok: false; reason: UnlockFailReason };

interface UnlockOptionsResponse {
  options: PublicKeyCredentialRequestOptionsJSON;
  hasBackup: boolean;
  wrapMethod: WrapMethod | null;
  boundCredentialId: string | null;
  /**
   * Credentials có prf backup row. Khi >1 và request chưa bind credentialId,
   * server KHÔNG inject prf eval (mỗi cred 1 salt riêng) — client chọn 1 cred
   * rồi re-POST {credentialId} để nhận options bound đúng salt.
   */
  prfCredentials?: string[];
  hasPassphraseBackup?: boolean;
}

interface BackupResponse {
  encrypted_private_key: string;
  iv: string;
  wrap_method: WrapMethod;
  kdf_salt: string | null;
  credential_id: string | null;
}

// ---------- internals ----------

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
  if (!res.ok) throw Object.assign(new Error(data.error ?? res.statusText), {
    status: res.status,
  });
  return data;
}

async function fetchBackup(ticket: string | null): Promise<BackupResponse | null> {
  // Header thay vì query param — tránh ticket lọt vào URL/logs.
  const res = await fetch("/api/keys/backup", {
    headers: ticket ? { "x-backup-ticket": ticket } : {},
  });
  if (res.status === 404) return null;
  const data = (await res.json().catch(() => ({}))) as BackupResponse & {
    error?: string;
  };
  if (!res.ok) {
    throw Object.assign(new Error(data.error ?? res.statusText), {
      status: res.status,
    });
  }
  return data;
}

/**
 * Blob local IndexedDB → fallback server backup → normalize StoredKeyBlob.
 * Per-credential rows: server trả row của credential mang trong ticket
 * (`assertion.id`) — không cần truyền credential_id param.
 *
 * Local blob prf-wrap ghi credential KHÁC cred vừa assert → sai row, phải
 * lấy server. Local blob passphrase-wrap khi vừa assert credential → ưu tiên
 * server trước (cred đó có thể có prf row riêng → mở được bằng sinh trắc học
 * thay vì bắt gõ mật khẩu khoá). Không có credential assert (đường
 * passphrase) → local-first như cũ.
 */
async function getKeyBlob(
  userId: string,
  ticket: string | null,
  assertedCredentialId?: string,
  /**
   * Chỉ nhận local blob khớp wrap method này (vd. 'passphrase'): local blob
   * prf-wrap không được che passphrase row trên server — phải fetch remote.
   */
  forMethod?: WrapMethod,
): Promise<{ blob: StoredKeyBlob; fromServer: boolean } | null> {
  const local = await loadWrappedKey(userId).catch(() => null);
  const preferRemote =
    !!assertedCredentialId &&
    !!local &&
    (local.wrapMethod === "webauthn_prf"
      ? !!local.credentialId && local.credentialId !== assertedCredentialId
      : true);
  const localUsable =
    !!local && !preferRemote && (!forMethod || local.wrapMethod === forMethod);
  if (local && localUsable) {
    return { blob: local, fromServer: false };
  }
  const remote = await fetchBackup(ticket);
  if (!remote) {
    // Server không có row cho cred này — vẫn trả local nếu có (passphrase
    // blob vẫn dùng được; cred-lệch thì unwrap fail ở caller như cũ).
    return local ? { blob: local, fromServer: false } : null;
  }
  return {
    fromServer: true,
    blob: {
      userId,
      encryptedPrivateKey: base64UrlToBytes(remote.encrypted_private_key)
        .buffer as ArrayBuffer,
      iv: base64UrlToBytes(remote.iv).buffer as ArrayBuffer,
      wrapMethod: remote.wrap_method,
      kdfSalt: remote.kdf_salt
        ? (base64UrlToBytes(remote.kdf_salt).buffer as ArrayBuffer)
        : (new Uint8Array(0).buffer as ArrayBuffer),
      // '' sentinel (passphrase row) → undefined ("không credential").
      credentialId: remote.credential_id || undefined,
      updatedAt: Date.now(),
    },
  };
}

/**
 * Unwrap blob → CryptoKeyPair + trạng thái cảnh báo H1.
 * Public key lấy từ BLOB (v2: pub kèm theo đã verify khớp priv tại
 * parseBackupIdentity; v1 legacy: pub derive từ priv) — KHÔNG tin
 * profiles.identity_public_key (user tự update được → vector key-swap).
 * Sau unwrap: so pub đã-verify với profiles — mismatch = dấu key-swap đã
 * xảy ra trên server → re-publish pub THẬT (từ blob) ngay tại đây, caller
 * surface warning (toast/console có cấu trúc).
 */
async function unwrapIdentity(
  blob: StoredKeyBlob,
  kek: CryptoKey,
): Promise<{
  pair: CryptoKeyPair;
  serverPubMismatch: boolean;
  legacyPriv: Uint8Array;
}> {
  const plaintext = await unwrapWithKek(
    kek,
    blob.encryptedPrivateKey,
    blob.iv,
  );
  // Throws KeyMismatchError khi blob v2 có cặp priv/pub lệch nhau (H1).
  const parsed = await parseBackupIdentity(plaintext);
  // Copy pkcs8 cho shadow migration (M1-PR6) — v3 backup legacy compartment
  // cần key material này; plaintext buffer gốc không có owner rõ ràng sau return.
  const legacyPriv = parsed.priv.slice(0);
  const privateKey = await importPrivateKeyPkcs8(parsed.priv, {
    extractable: false,
  });
  const publicKey = await importPublicKeyJwk(parsed.pub);

  const supabase = createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("identity_public_key")
    .eq("id", blob.userId)
    .maybeSingle();
  if (error) throw error;
  const serverJwk = data?.identity_public_key as
    | IdentityPublicJwk
    | undefined;
  const serverPubMismatch =
    !serverJwk?.x || !samePublicKey(serverJwk, parsed.pub);
  if (serverPubMismatch) {
    // Blob là nguồn chân lý → đưa pub THẬT (từ blob) trở lại profiles.
    // Publish/read-back fail phải làm unlock fail, không báo đã khôi phục.
    await publishIdentityKey(publicKey);
  }
  return { pair: { privateKey, publicKey }, serverPubMismatch, legacyPriv };
}

/**
 * Enroll giữ pair extractable để export pkcs8 làm backup — sau khi backup
 * xong, unlock store phải nhận bản NON-EXTRACTABLE (invariant unlock.ts;
 * pattern nonExtractablePair trong EnrollSheet). Re-import cùng pkcs8 với
 * extractable:false — WebCrypto cho phép, không cần export lại.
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

function mapWebAuthnError(e: unknown): UnlockFailReason {
  const name = (e as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "AbortError") return "cancelled";
  if (name === "NotSupportedError") return "not-supported";
  return "error";
}

// ---------- hook ----------

export function useUnlock() {
  const isUnlocked = useUnlockStore((s) => s.isUnlocked);
  const [phase, setPhase] = useState<UnlockPhase>(
    isUnlocked ? "unlocked" : "idle",
  );
  const [failReason, setFailReason] = useState<UnlockFailReason | null>(null);
  const [error, setError] = useState<string | null>(null);

  const finish = useCallback(
    (pair: CryptoKeyPair, userId: string) => {
      useUnlockStore.getState().unlock(pair, userId);
      setPhase("unlocked");
      setFailReason(null);
      setError(null);
    },
    [],
  );

  const fail = useCallback(
    (reason: UnlockFailReason, message?: string): UnlockResult => {
      // "cancelled" không phải lỗi — quay về idle để user bấm lại.
      setPhase(reason === "cancelled" ? "idle" : "error");
      setFailReason(reason);
      setError(message ?? null);
      return { ok: false, reason };
    },
    [],
  );

  /** Face ID/Touch ID/Windows Hello → PRF → unwrap → unlock. */
  const unlockWithBiometric = useCallback(async (): Promise<UnlockResult> => {
    setPhase("asserting");
    setError(null);
    try {
      const userId = await getSessionUserId();
      if (!userId) return fail("error", "Chưa đăng nhập");

      let optRes = await postJson<UnlockOptionsResponse>(
        "/api/webauthn/unlock/options",
        {},
      );

      // Nhiều prf backup rows: server trả prfCredentials và KHÔNG inject eval
      // (mỗi credential 1 salt riêng — inject sai salt = unwrap fail). Chọn 1
      // credential — ưu tiên cred ghi trong blob local (unlock offline-friendly)
      // — rồi re-POST {credentialId} để nhận options bound đúng salt.
      const prfExt = optRes.options.extensions?.prf;
      const prfCreds = optRes.prfCredentials ?? [];
      if (!prfExt?.eval && !prfExt?.evalByCredential && prfCreds.length > 0) {
        const local = await loadWrappedKey(userId).catch(() => null);
        const pick =
          local?.credentialId && prfCreds.includes(local.credentialId)
            ? local.credentialId
            : prfCreds[0];
        optRes = await postJson<UnlockOptionsResponse>(
          "/api/webauthn/unlock/options",
          { credentialId: pick },
        );
      }
      const { options, wrapMethod } = optRes;

      // Backup passphrase-wrap → nhảy thẳng PassphraseSheet, không prompt
      // Face ID. Per-credential rows: passphrase row có thể TỒN TẠI SONG SONG
      // prf rows — nếu options kèm prf eval (eval/evalByCredential) thì vẫn
      // mở được bằng sinh trắc học, không bắt user gõ mật khẩu khoá.
      const hasPrfEval =
        !!options.extensions?.prf?.eval ||
        !!options.extensions?.prf?.evalByCredential;
      if (wrapMethod === "passphrase" && !hasPrfEval) {
        return fail("passphrase-required");
      }

      const assertion = await startAuthentication({
        optionsJSON: decodePrfEval(options),
      });
      const prfOutput = extractPrfOutput(assertion);

      setPhase("unwrapping");
      const { ticket } = await postJson<{ ticket: string }>(
        "/api/webauthn/unlock/verify",
        { assertion: sanitizeAssertion(assertion) },
      );

      // assertion.id = credential b64url vừa assert → chọn đúng backup row
      // (ticket mang cred; server trả row prf của credential đó).
      const blobResult = await getKeyBlob(userId, ticket, assertion.id);
      if (!blobResult) return fail("no-backup", "Không tìm thấy bản sao khoá");
      const { blob, fromServer } = blobResult;

      if (blob.wrapMethod === "passphrase") {
        return fail("passphrase-required");
      }
      if (!prfOutput) {
        return fail(
          "no-prf",
          "Khoá sinh trắc học cần iOS 18.4+ hoặc Android (Chrome + Google Password Manager, Firefox 149+) — máy này dùng mật khẩu khoá nhé",
        );
      }

      const kek = await deriveKekFromPrf(prfOutput);
      let pair: CryptoKeyPair;
      let serverPubMismatch = false;
      let legacyPriv: Uint8Array | null = null;
      try {
        const r = await unwrapIdentity(blob, kek);
        pair = r.pair;
        serverPubMismatch = r.serverPubMismatch;
        legacyPriv = r.legacyPriv;
      } catch (e) {
        if (e instanceof KeyMismatchError) {
          // H1 fail-closed: KHÔNG publish gì, KHÔNG unlock với cặp key lệch.
          return fail(
            "key-mismatch",
            "Phát hiện khoá không nhất quán — liên hệ hỗ trợ",
          );
        }
        return fail("error", "Không mở được khoá — credential không khớp");
      }

      if (serverPubMismatch) {
        // H1: pub trên server từng bị hoán đổi — blob đã re-publish pub thật.
        console.warn(
          "[unlock] identity_public_key trên server lệch blob — đã khôi phục",
          { userId },
        );
        showToast(
          "Đã phát hiện và khắc phục khoá không nhất quán trên máy chủ",
          "⚠️",
        );
      }

      if (fromServer) {
        // Cache lại blob xuống IndexedDB cho lần unlock sau (offline OK).
        await saveWrappedKey({
          ...blob,
          publicKeyJwk: await exportPublicKeyJwk(pair.publicKey),
        }).catch(() => {});
      }
      finish(pair, userId);
      // M3-PR3 v3 runtime — load device keys + derive local state key vào
      // memory. Fire-and-forget như shadow migration: failure → v3 unavailable
      // → send path fallback v2, không bao giờ ảnh hưởng unlock.
      void initV3Runtime(userId, new Uint8Array(prfOutput)).catch(() => {});
      // M1-PR6 shadow migration — fire-and-forget, không bao giờ ảnh hưởng
      // unlock result. Ticket vừa verify là step-up hợp lệ cho bootstrap.
      if (legacyPriv) {
        const privCopy = legacyPriv;
        void runShadowMigration({
          userId,
          ticket,
          credentialId: assertion.id,
          secret: { kind: "prf", output: new Uint8Array(prfOutput) },
          legacyPrivPkcs8: privCopy,
          legacyPubJwk: await exportPublicKeyJwk(pair.publicKey),
        })
          .then((r) => {
            privCopy.fill(0);
            if (r !== "done" && r !== "already-migrated" && r !== "disabled") {
              console.warn("[shadow-migration] result:", r);
            }
          })
          .catch(() => privCopy.fill(0));
      }
      return { ok: true };
    } catch (e) {
      const err = e as Error & { status?: number };
      // Không có credential nào → tài khoản passphrase-only → nhảy sheet.
      if (err.status === 404 && err.message === "no_credentials") {
        return fail("passphrase-required");
      }
      return fail(mapWebAuthnError(e), err.message);
    }
  }, [fail, finish]);

  /** Fallback: PBKDF2(passphrase, kdf_salt) → unwrap. Chỉ cho wrap_method='passphrase'. */
  const unlockWithPassphrase = useCallback(
    async (passphrase: string): Promise<UnlockResult> => {
      setPhase("unwrapping");
      setError(null);
      try {
        const userId = await getSessionUserId();
        if (!userId) return fail("error", "Chưa đăng nhập");

        // Server chỉ trả passphrase-backup (sentinel row) khi không có ticket
        // — local prf blob không được che nó (per-credential rows).
        let blobResult;
        try {
          blobResult = await getKeyBlob(userId, null, undefined, "passphrase");
        } catch (e) {
          if ((e as { status?: number }).status === 403) {
            return fail(
              "biometric-required",
              "Khoá được bọc bằng sinh trắc học — mở bằng Face ID",
            );
          }
          throw e;
        }
        if (!blobResult) return fail("no-backup", "Không tìm thấy bản sao khoá");
        const { blob, fromServer } = blobResult;

        if (blob.wrapMethod !== "passphrase") {
          return fail(
            "biometric-required",
            "Khoá được bọc bằng sinh trắc học — mở bằng Face ID",
          );
        }

        const kek = await deriveKekFromPassphrase(passphrase, blob.kdfSalt);
        let pair: CryptoKeyPair;
        let serverPubMismatch = false;
        try {
          const r = await unwrapIdentity(blob, kek);
          pair = r.pair;
          serverPubMismatch = r.serverPubMismatch;
        } catch (e) {
          if (e instanceof KeyMismatchError) {
            return fail(
              "key-mismatch",
              "Phát hiện khoá không nhất quán — liên hệ hỗ trợ",
            );
          }
          return fail("bad-passphrase", "Mật khẩu khoá không đúng");
        }

        if (serverPubMismatch) {
          console.warn(
            "[unlock] identity_public_key trên server lệch blob — đã khôi phục",
            { userId },
          );
          showToast(
            "Đã phát hiện và khắc phục khoá không nhất quán trên máy chủ",
            "⚠️",
          );
        }

        if (fromServer) {
          await saveWrappedKey({
            ...blob,
            publicKeyJwk: await exportPublicKeyJwk(pair.publicKey),
          }).catch(() => {});
        }
        finish(pair, userId);
        return { ok: true };
      } catch (e) {
        return fail("error", (e as Error).message);
      }
    },
    [fail, finish],
  );

  /**
   * EnrollFace: tạo credential + wrap identity key bằng PRF → backup.
   * `identity.privateKey` phải còn extractable (keygen vừa xong).
   * H2: tài khoản đã có ≥1 credential → server đòi password re-auth
   * (opts.password) → thiếu/khu sai → reason "reauth-required" (client
   * prompt inline rồi retry).
   */
  const enrollBiometric = useCallback(
    async (
      identity: CryptoKeyPair,
      opts: { deviceLabel?: string; password?: string; ticket?: string } = {},
    ): Promise<UnlockResult> => {
      setPhase("asserting");
      setError(null);
      try {
        const userId = await getSessionUserId();
        if (!userId) return fail("error", "Chưa đăng nhập");

        const salt = newKdfSalt();
        const saltB64 = bytesToBase64Url(salt);

        // 1. registration options → inject prf.eval salt (client-side — server
        //    không cần biết salt; options JSON là input cho navigator).
        //    H2: kèm password re-auth cho server step-up gate.
        let options: PublicKeyCredentialCreationOptionsJSON;
        try {
          options = await postJson<PublicKeyCredentialCreationOptionsJSON>(
            "/api/webauthn/register/options",
            {
              // Server W1 gate kiểm cả credentials + identity_public_key +
              // backups; ticket từ recover là step-up hợp lệ cho cả 3 trường hợp.
              ...(opts.password !== undefined
                ? { password: opts.password }
                : {}),
              ...(opts.ticket ? { ticket: opts.ticket } : {}),
            },
          );
        } catch (e) {
          const err = e as Error & { status?: number };
          if (err.message === "reauth-required") {
            return fail(
              "reauth-required",
              "Xác nhận mật khẩu để thêm khoá mới",
            );
          }
          throw e;
        }
        const optionsWithPrf: PublicKeyCredentialCreationOptionsJSON = {
          ...options,
          extensions: {
            ...options.extensions,
            prf: { eval: { first: salt as unknown as BufferSource } },
          },
        };
        const attestation = await startRegistration({
          optionsJSON: optionsWithPrf,
        });
        let prfOutput = extractPrfOutput(attestation);

        // 2. verify attestation → credential row + backup ticket.
        const { credentialId, ticket } = await postJson<{
          credentialId: string;
          ticket: string;
        }>("/api/webauthn/register/verify", {
          attestation: sanitizeAttestation(attestation),
          deviceLabel: opts.deviceLabel,
        });

        // 3. Fallback: authenticator không trả PRF lúc create → 1 assertion
        //    ceremony với cùng salt (Chrome cũ/security keys).
        if (!prfOutput) {
          const { options: authnOptions } =
            await postJson<UnlockOptionsResponse>(
              "/api/webauthn/unlock/options",
              { credentialId, salt: saltB64 },
            );
          const assertion = await startAuthentication({
            optionsJSON: decodePrfEval(authnOptions),
          });
          prfOutput = extractPrfOutput(assertion);
          await postJson("/api/webauthn/unlock/verify", {
            assertion: sanitizeAssertion(assertion),
          });
        }
        if (!prfOutput) {
          return fail(
            "no-prf",
            "Khoá sinh trắc học cần iOS 18.4+ (iCloud Keychain) hoặc Android (Chrome + Google Password Manager, Firefox 149+) — máy này dùng mật khẩu khoá nhé",
          );
        }

        // 4. Wrap + backup + local keystore + publish pubkey.
        //    Per-credential rows: mỗi credential 1 backup row riêng
        //    (PK user_id+credential_id) — credential mới ghi row mới,
        //    không đè row của thiết bị khác.
        //    H1: blob v2 — plaintext JSON {v:2, priv, pub} (pub kèm priv).
        setPhase("unwrapping");
        const kek = await deriveKekFromPrf(prfOutput);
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
            wrap_method: "webauthn_prf",
            kdf_salt: saltB64,
            credential_id: credentialId,
            ticket,
          }),
        });
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(d.error ?? "backup failed");
        }

        await saveWrappedKey({
          userId,
          encryptedPrivateKey: blob,
          iv,
          wrapMethod: "webauthn_prf",
          kdfSalt: salt.buffer as ArrayBuffer,
          credentialId,
          publicKeyJwk,
          updatedAt: Date.now(),
        });
        await publishIdentityKey(identity.publicKey);

        finish(await nonExtractablePair(pkcs8, identity.publicKey), userId);
        return { ok: true };
      } catch (e) {
        return fail(mapWebAuthnError(e), (e as Error).message);
      }
    },
    [fail, finish],
  );

  /**
   * Enroll không-PRF: wrap bằng passphrase → backup row wrap_method='passphrase'
   * với sentinel credential_id (row "không credential" — 1 row/user, tồn tại
   * song song với các prf rows — không đè kênh sinh trắc học).
   * H2: PUT passphrase giờ cần ticket (assertion vừa verify, opts.ticket)
   * HOẶC password re-auth (opts.password) — session trộm không ghi đè được.
   */
  const enrollPassphrase = useCallback(
    async (
      identity: CryptoKeyPair,
      passphrase: string,
      opts: { ticket?: string; password?: string } = {},
    ): Promise<UnlockResult> => {
      setPhase("unwrapping");
      setError(null);
      try {
        const userId = await getSessionUserId();
        if (!userId) return fail("error", "Chưa đăng nhập");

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
            ...(opts.ticket ? { ticket: opts.ticket } : {}),
            ...(opts.password !== undefined ? { password: opts.password } : {}),
          }),
        });
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { error?: string };
          if (d.error === "reauth-required") {
            return fail(
              "reauth-required",
              "Xác nhận mật khẩu đăng nhập để lưu bản sao khoá",
            );
          }
          if (d.error === "assertion_required") {
            return fail(
              "error",
              "Đã có kênh sinh trắc học — cần xác thực để thêm mật khẩu khoá",
            );
          }
          throw new Error(d.error ?? "backup failed");
        }

        await saveWrappedKey({
          userId,
          encryptedPrivateKey: blob,
          iv,
          wrapMethod: "passphrase",
          kdfSalt: salt.buffer as ArrayBuffer,
          publicKeyJwk,
          updatedAt: Date.now(),
        });
        await publishIdentityKey(identity.publicKey);

        finish(await nonExtractablePair(pkcs8, identity.publicKey), userId);
        return { ok: true };
      } catch (e) {
        return fail("error", (e as Error).message);
      }
    },
    [fail, finish],
  );

  /** Có wrapped blob local không? (quyết định UI: biometric hay passphrase) */
  const checkLocalBlob = useCallback(async (): Promise<StoredKeyBlob | null> => {
    const userId = await getSessionUserId();
    if (!userId) return null;
    return loadWrappedKey(userId).catch(() => null);
  }, []);

  const lock = useCallback(() => {
    useUnlockStore.getState().lock();
    setPhase("idle");
    setFailReason(null);
    setError(null);
  }, []);

  return {
    phase,
    isUnlocked,
    failReason,
    error,
    unlockWithBiometric,
    unlockWithPassphrase,
    enrollBiometric,
    enrollPassphrase,
    checkLocalBlob,
    lock,
  };
}
