// Shadow migration v2→v3 — M1-PR6, RFC 005 §migration.
// Chạy silent sau unlock thành công, FIRE-AND-FORGET: không bao giờ block/fail
// unlock path, không xoá legacy backup, không publish enforcement. Mọi lỗi
// đều nuốt thành result code — caller chỉ log.
//
// Flow genesis (account chưa có security state):
//   generate AIK + device keys → persist wrapped local → build+sign cert →
//   POST /api/keys/devices/bootstrap (ticket step-up) → create+verify v3
//   backup local roundtrip → PUT /api/keys/recovery (pending, internal-only).
// Resume (bootstrap xong nhưng backup fail/timeout ở lần trước):
//   server có devices + local identity còn → chỉ tạo lại v3 backup.
// Retry nguyên trạng an toàn nhờ client-generated backup id + idempotent PUT.

"use client";

import {
  signDeviceCertV1,
  DEVICE_CERT_PROTOCOL_SUITE,
} from "@/lib/crypto/device-cert";
import {
  generateGenesisKeyMaterial,
  exportDeviceIdentityPlaintext,
  exportDeviceIdentityPublicMeta,
  wrapDeviceIdentity,
  unwrapDeviceIdentity,
  saveDeviceIdentity,
  loadDeviceIdentity,
  deviceIdentityPrivFromBase64Url,
  type DeviceIdentitySecret,
} from "@/lib/crypto/device-identity";
import {
  wrapBackupPayloadV3,
  unwrapBackupPayloadV3,
  deriveBackupV3KekFromPrf,
  deriveBackupV3KekFromPassphrase,
  newBackupV3KdfSalt,
  BACKUP_V3_PBKDF2_MIN_ITERATIONS,
  BACKUP_V3_SUITE,
} from "@/lib/keys/backup-v3";
import {
  importEcdsaP256PrivateKeyPkcs8,
  type DeviceCertPayloadV1,
} from "@/lib/crypto/device-cert";
import { bytesToBase64Url } from "@/lib/crypto/encoding";
import type { IdentityPublicJwk } from "@/lib/crypto/identity";

export type ShadowMigrationResult =
  | "done" // genesis bootstrap + backup hoàn tất (hoặc đã xong từ trước)
  | "backup-created" // resume path: chỉ cần tạo lại backup
  | "already-migrated" // devices + backup đều đã có — no-op
  | "disabled" // client flag tắt
  | "server-disabled" // server routes chưa bật flag (404)
  | "foreign-device" // server đã có devices nhưng máy này không phải máy đó
  | "step-up-missing" // không có ticket — không đủ step-up, bỏ qua
  | "error";

export function shadowMigrationEnabled(): boolean {
  return process.env.NEXT_PUBLIC_M1_SHADOW_MIGRATION === "1";
}

const CERT_LIFETIME_SECONDS = 365 * 24 * 60 * 60; // đúng cap server enforce

async function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function putJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

interface DeviceRow {
  id: string;
  status: string;
  aik_epoch: number;
}

async function fetchDevices(): Promise<DeviceRow[] | "disabled" | "error"> {
  try {
    const res = await fetch("/api/keys/devices", { cache: "no-store" });
    if (res.status === 404) return "disabled";
    if (!res.ok) return "error";
    const data = (await res.json()) as { devices?: DeviceRow[] };
    return Array.isArray(data.devices) ? data.devices : [];
  } catch {
    return "error";
  }
}

interface RecoveryBackupMeta {
  id: string;
  status: string;
  account_key_epoch: number;
}

async function fetchRecoveryBackups(): Promise<RecoveryBackupMeta[] | "error"> {
  try {
    const res = await fetch("/api/keys/recovery", { cache: "no-store" });
    if (!res.ok) return "error";
    const data = (await res.json()) as { backups?: RecoveryBackupMeta[] };
    return Array.isArray(data.backups) ? data.backups : [];
  } catch {
    return "error";
  }
}

function deriveV3Kek(
  secret: DeviceIdentitySecret,
  salt: Uint8Array,
): Promise<CryptoKey> {
  if (secret.kind === "prf") {
    return deriveBackupV3KekFromPrf(secret.output.subarray(0, 32), salt);
  }
  return deriveBackupV3KekFromPassphrase(secret.passphrase, {
    salt,
    iterations: BACKUP_V3_PBKDF2_MIN_ITERATIONS,
  });
}

/**
 * Tạo + verify + upload một v3 backup row. Verify = unwrap roundtrip LOCAL
 * trước khi upload (acceptance: create/verify internal-only) — ciphertext hỏng
 * không bao giờ rời máy.
 */
async function createAndUploadV3Backup(args: {
  userId: string;
  epoch: number;
  aikPrivB64: string;
  aikPub: IdentityPublicJwk;
  legacyPrivPkcs8: Uint8Array | null;
  legacyPubJwk: IdentityPublicJwk | null;
  secret: DeviceIdentitySecret;
  credentialId: string | null;
  ticket: string;
}): Promise<boolean> {
  const backupId = crypto.randomUUID();
  const method = args.secret.kind === "prf" ? "webauthn_prf" : "passphrase";

  const payload = {
    v: 3,
    suite: BACKUP_V3_SUITE,
    account_id: args.userId,
    key_epoch: args.epoch,
    created_at: new Date().toISOString(),
    aik: { priv: args.aikPrivB64, pub: args.aikPub },
    // Legacy compartment: opt-in explicit cho migration — v3 backup trở thành
    // superset của v2, đọc được pre-ratchet history. Ratchet keys KHÔNG bao
    // giờ nằm trong đây (decision D05).
    legacy:
      args.legacyPrivPkcs8 && args.legacyPubJwk
        ? {
            kind: "legacy-ecdh-p256",
            priv: bytesToBase64Url(args.legacyPrivPkcs8),
            pub: args.legacyPubJwk,
            required_for: "pre-ratchet-history",
          }
        : null,
    extensions: {},
  };

  const salt = newBackupV3KdfSalt();
  const kek = await deriveV3Kek(args.secret, salt);
  const aadContext = {
    userId: args.userId,
    backupId,
    method: method as "webauthn_prf" | "passphrase",
    keyEpoch: args.epoch,
  };

  const wrapped = await wrapBackupPayloadV3({
    payload,
    kek,
    aadContext,
  });

  // Internal verify — unwrap roundtrip trước khi upload.
  const verified = await unwrapBackupPayloadV3({
    ciphertext: wrapped.ciphertext,
    iv: wrapped.iv,
    kek,
    aadContext,
    expectedAccountId: args.userId,
  });
  if (
    verified.payload.key_epoch !== args.epoch ||
    verified.payload.aik.priv !== args.aikPrivB64
  ) {
    return false;
  }
  verified.plaintext.fill(0);
  wrapped.plaintext.fill(0);

  const res = await putJson("/api/keys/recovery", {
    id: backupId,
    wrap_method: method,
    credential_id: method === "webauthn_prf" ? args.credentialId : null,
    kdf_salt: bytesToBase64Url(salt),
    kdf_iterations:
      method === "passphrase" ? BACKUP_V3_PBKDF2_MIN_ITERATIONS : null,
    ciphertext: bytesToBase64Url(wrapped.ciphertext),
    iv: bytesToBase64Url(wrapped.iv),
    account_key_epoch: args.epoch,
    ticket: args.ticket,
  });
  return res.ok;
}

function platformLabel(): string {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/windows/i.test(ua)) return "windows";
  if (/mac os/i.test(ua)) return "macos";
  if (/linux/i.test(ua)) return "linux";
  return "unknown";
}

/**
 * Entry point — gọi fire-and-forget sau unlock thành công.
 * `legacyPrivPkcs8` là bytes plaintext của legacy identity (đã có sẵn trong
 * memory ở unlock path); hàm này KHÔNG zero — ownership thuộc caller.
 */
export async function runShadowMigration(args: {
  userId: string;
  ticket: string | null;
  credentialId?: string | null;
  secret: DeviceIdentitySecret;
  legacyPrivPkcs8: Uint8Array;
  legacyPubJwk: IdentityPublicJwk;
}): Promise<ShadowMigrationResult> {
  try {
    if (!shadowMigrationEnabled()) return "disabled";
    if (!args.ticket) return "step-up-missing";

    const devices = await fetchDevices();
    if (devices === "disabled") return "server-disabled";
    if (devices === "error") return "error";

    const local = await loadDeviceIdentity(args.userId);
    const activeDevices = devices.filter((d) => d.status === "active");

    // ── foreign device: server đã enroll bằng máy khác, máy này không có
    //    local identity → cần device-to-device provisioning (out of scope).
    if (activeDevices.length > 0 && !local) return "foreign-device";

    // ── resume/ensure: server có device của máy này + local còn nguyên.
    if (activeDevices.length > 0 && local) {
      const mine = activeDevices.find((d) => d.id === local.deviceId);
      if (!mine) return "foreign-device";
      const epoch = Math.max(...activeDevices.map((d) => d.aik_epoch));
      const backups = await fetchRecoveryBackups();
      if (backups === "error") return "error";
      const hasCurrent = backups.some(
        (b) =>
          b.account_key_epoch === epoch &&
          (b.status === "active" || b.status === "pending"),
      );
      if (hasCurrent) return "already-migrated";

      const plaintext = await unwrapDeviceIdentity(local, args.secret);
      const ok = await createAndUploadV3Backup({
        userId: args.userId,
        epoch,
        aikPrivB64: plaintext.aikPriv,
        aikPub: local.publicMeta.aikPub,
        legacyPrivPkcs8: args.legacyPrivPkcs8,
        legacyPubJwk: args.legacyPubJwk,
        secret: args.secret,
        credentialId: args.credentialId ?? null,
        ticket: args.ticket,
      });
      return ok ? "backup-created" : "error";
    }

    // ── genesis: server chưa có security state.
    //    Nếu local đã có identity (bootstrap lần trước fail giữa chừng) →
    //    retry với cùng device keys thay vì generate mới.
    let deviceId: string;
    let aikPub: IdentityPublicJwk;
    let dakPub: IdentityPublicJwk;
    let dskPub: IdentityPublicJwk;
    let aikPrivB64: string;
    let aikPrivateKey: CryptoKey;

    if (local) {
      const plaintext = await unwrapDeviceIdentity(local, args.secret);
      deviceId = local.deviceId;
      aikPub = local.publicMeta.aikPub;
      dakPub = local.publicMeta.dakPub;
      dskPub = local.publicMeta.dskPub;
      aikPrivB64 = plaintext.aikPriv;
      aikPrivateKey = await importEcdsaP256PrivateKeyPkcs8(
        deviceIdentityPrivFromBase64Url(plaintext.aikPriv),
      );
    } else {
      const keys = await generateGenesisKeyMaterial();
      const [plaintext, meta] = await Promise.all([
        exportDeviceIdentityPlaintext(keys),
        exportDeviceIdentityPublicMeta(keys),
      ]);
      deviceId = keys.deviceId;
      aikPub = meta.aikPub;
      dakPub = meta.dakPub;
      dskPub = meta.dskPub;
      aikPrivB64 = plaintext.aikPriv;
      aikPrivateKey = keys.aik.privateKey;

      // Persist wrapped TRƯỚC bootstrap — server thành công mà local mất thì
      // machine rơi vào foreign-device dead-end. Retry path ở trên xử lý
      // trường hợp bootstrap fail sau persist.
      const record = await wrapDeviceIdentity({
        userId: args.userId,
        deviceId,
        plaintext,
        publicMeta: meta,
        secret: args.secret,
      });
      await saveDeviceIdentity(record);
    }

    const now = Math.floor(Date.now() / 1000);
    const certPayload: DeviceCertPayloadV1 = {
      v: 1,
      suite: DEVICE_CERT_PROTOCOL_SUITE,
      account: args.userId,
      device: deviceId,
      aik_epoch: 1,
      cert_serial: 1,
      dak: dakPub,
      dsk: dskPub,
      created_at: now,
      expires_at: now + CERT_LIFETIME_SECONDS,
      // Chưa có capability enforcement nào — empty canonical set hợp lệ.
      capabilities: [],
    };
    const signed = await signDeviceCertV1({
      payload: certPayload,
      aikPrivateKey,
    });

    const res = await postJson("/api/keys/devices/bootstrap", {
      device_id: deviceId,
      device_label: null,
      platform: platformLabel(),
      aik_public_key: aikPub,
      cert_payload: signed.payload,
      cert_signature: bytesToBase64Url(signed.signature),
      ticket: args.ticket,
    });

    let epoch = 1;
    if (!res.ok) {
      // 409 already_bootstrapped: session song song của cùng user thắng race —
      // coi như bootstrap xong, nhưng phải đọc epoch thật cho backup.
      if (res.status !== 409) return "error";
      const after = await fetchDevices();
      if (after === "disabled" || after === "error") return "error";
      const active = after.filter((d) => d.status === "active");
      if (active.length === 0) return "error";
      epoch = Math.max(...active.map((d) => d.aik_epoch));
    } else {
      const data = (await res.json()) as { account_key_epoch?: number };
      if (
        typeof data.account_key_epoch === "number" &&
        data.account_key_epoch > 0
      ) {
        epoch = data.account_key_epoch;
      }
    }

    const ok = await createAndUploadV3Backup({
      userId: args.userId,
      epoch,
      aikPrivB64,
      aikPub,
      legacyPrivPkcs8: args.legacyPrivPkcs8,
      legacyPubJwk: args.legacyPubJwk,
      secret: args.secret,
      credentialId: args.credentialId ?? null,
      ticket: args.ticket,
    });
    return ok ? "done" : "error";
  } catch (e) {
    console.warn("[shadow-migration] aborted", (e as Error)?.message);
    return "error";
  }
}
