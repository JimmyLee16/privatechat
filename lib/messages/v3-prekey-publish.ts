// Prekey publish flow (M3-PR4) — last mile của roundtrip: không có published
// prekeys thì không ai claim được → không establish session nào. Chạy sau
// v3 runtime init khi vault rỗng hoặc OPK dưới threshold.
//
// Ordering: generate keys → vault write TRƯỚC upload. Crash giữa chừng để
// lại privates chưa publish trong vault — retry upload lần sau dùng cùng key
// material (idempotent-ish phía server theo id). Hướng ngược lại (upload
// trước) rủi ro mất privates = keys mồ côi trên server, tệ hơn.

import { getDeviceRuntimeKeys } from "../crypto/device-runtime";
import {
  getPrekeyVault,
  vaultStoreSpk,
  vaultStoreOpks,
} from "../crypto/prekey-vault-store";
import {
  generateSpk,
  generateOpkBatch,
  signSpk,
  OPK_BATCH_SIZE,
  OPK_REPLENISH_THRESHOLD,
} from "../crypto/prekeys";
import { exportPrivateKeyPkcs8 } from "../crypto/identity";
import { bytesToBase64Url } from "../crypto/encoding";

export type PrekeyPublishResult =
  | "published"
  | "already-healthy"
  | "unavailable"
  | "upload-failed";

interface PrekeyStatus {
  opk_available_count?: number;
  active_spk?: { id: string; serial: number } | null;
}

async function fetchStatus(deviceId: string): Promise<PrekeyStatus | null> {
  try {
    const res = await fetch(`/api/keys/prekeys/status?device_id=${deviceId}`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as PrekeyStatus;
  } catch {
    return null;
  }
}

/**
 * Đảm bảo device có SPK active + OPK inventory đủ trên server. Fire-and-forget
 * sau v3 runtime init — failure không ảnh hưởng unlock/send hiện tại, chỉ
 * nghĩa là inbound establish chưa sẵn sàng.
 */
export async function ensurePrekeysPublished(
  userId: string,
): Promise<PrekeyPublishResult> {
  const keys = getDeviceRuntimeKeys(userId);
  const vault = getPrekeyVault(userId);
  if (!keys || !vault) return "unavailable";

  const status = await fetchStatus(keys.deviceId);
  const needSpk = !status?.active_spk;
  const opkCount = status?.opk_available_count ?? 0;
  const needOpk = opkCount < OPK_REPLENISH_THRESHOLD;
  if (!needSpk && !needOpk) return "already-healthy";

  try {
    if (needSpk) {
      const serial = vault.spkSerial + 1;
      const spk = await generateSpk();
      const signature = await signSpk({
        deviceId: keys.deviceId,
        spkId: spk.spkId,
        spkPublicKey: spk.publicKey,
        validFromUnix: spk.validFromUnix,
        validUntilUnix: spk.validUntilUnix,
        dskPrivateKey: keys.dskPrivateKey,
      });
      const pkcs8 = await exportPrivateKeyPkcs8(spk.keyPair.privateKey);
      // Vault TRƯỚC upload — xem ordering note đầu file.
      await vaultStoreSpk(
        userId,
        spk.spkId,
        bytesToBase64Url(pkcs8),
        spk.publicKey,
        serial,
      );
      const res = await fetch("/api/keys/prekeys/spk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_id: keys.deviceId,
          spk_id: spk.spkId,
          public_key: spk.publicKey,
          signature: bytesToBase64Url(signature),
          serial,
          valid_from_unix: spk.validFromUnix,
          valid_until_unix: spk.validUntilUnix,
        }),
      });
      if (!res.ok) return "upload-failed";
    }

    if (needOpk) {
      const batch = await generateOpkBatch(OPK_BATCH_SIZE);
      const entries: Record<string, string> = {};
      const uploadRows: { id: string; public_key: unknown }[] = [];
      for (const opk of batch) {
        const privBytes = await exportPrivateKeyPkcs8(opk.keyPair.privateKey);
        entries[opk.opkId] = bytesToBase64Url(privBytes);
        uploadRows.push({ id: opk.opkId, public_key: opk.publicKey });
      }
      await vaultStoreOpks(userId, entries);
      const res = await fetch("/api/keys/prekeys/opk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ device_id: keys.deviceId, prekeys: uploadRows }),
      });
      if (!res.ok) return "upload-failed";
    }
    return "published";
  } catch {
    return "upload-failed";
  }
}

