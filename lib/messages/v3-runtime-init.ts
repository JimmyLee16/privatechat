// Glue init v3 runtime sau unlock (M3-PR3). Tách riêng khỏi use-unlock để
// giữ hook gọn — failure ở đây KHÔNG BAO GIỜ propagate: v3 unavailable thì
// send path fallback v2 sender-key.
//
// M3 internal limitation: chỉ init trên PRF/biometric unlock — root secret
// cho local state key là PRF output (high entropy). Passphrase unlock không
// init v3 (passphrase utf8 entropy thấp, không đủ làm root cho ratchet state
// encryption) — hardening thuộc milestone sau.

import { loadDeviceRuntimeKeys } from "../crypto/device-runtime";
import { deriveLocalStateKey } from "../crypto/local-state";
import {
  deriveLocalContentKey,
  cacheLocalContentKey,
  clearLocalContentKeys,
} from "../crypto/local-content";
import { initPrekeyVault, clearPrekeyVaults } from "../crypto/prekey-vault-store";
import { cacheV3LocalStateKey } from "./v3-send";
import { ensurePrekeysPublished } from "./v3-prekey-publish";

export async function initV3Runtime(
  userId: string,
  prfOutput: Uint8Array,
): Promise<"ready" | "no-device-identity"> {
  const keys = await loadDeviceRuntimeKeys(userId, {
    kind: "prf",
    output: prfOutput,
  });
  if (!keys) return "no-device-identity";
  const stateKey = await deriveLocalStateKey(prfOutput);
  cacheV3LocalStateKey(userId, stateKey);
  // LocalContentKey cùng root nhưng domain-separated (§10.5) — render history
  // + backfill đều đi qua store này.
  cacheLocalContentKey(userId, await deriveLocalContentKey(prfOutput));
  // Vault unwrap cùng secret — failure không chặn runtime (inbound establish
  // sẽ locked thay vì crash app). Publish fire-and-forget sau đó.
  try {
    await initPrekeyVault(userId, { kind: "prf", output: prfOutput });
    void ensurePrekeysPublished(userId).catch(() => {});
  } catch {
    // vault unwrap fail (tamper/secret mismatch) — inbound unavailable
  }
  // Control channel drain (M3-PR6): xử lý resend_request/session_reset pending
  // từ trước. Fire-and-forget — control là best-effort recovery machinery.
  void import("./v3-control")
    .then((m) => m.processV3ControlEnvelopes(userId))
    .catch(() => {});
  startControlRealtime(userId, keys.deviceId);
  return "ready";
}

// Control channel trigger: KHÔNG thể dùng postgres_changes vì
// control_envelopes zero client policies (RLS chặn cả realtime row events —
// xem 0067 migration notes). Thay vào đó poll nhẹ 45s trong lúc unlocked +
// drain-on-init. Latency chấp nhận được cho recovery machinery; fetch RPC
// chỉ trả rows của device nên chi phí nhỏ.
let controlPollTimer: ReturnType<typeof setInterval> | null = null;
const CONTROL_POLL_MS = 45_000;

function startControlRealtime(userId: string, deviceId: string): void {
  void deviceId; // poll không cần filter phía client — RPC scope theo device
  stopControlRealtime();
  controlPollTimer = setInterval(() => {
    void import("./v3-control")
      .then((m) => m.processV3ControlEnvelopes(userId))
      .catch(() => {});
  }, CONTROL_POLL_MS);
}

function stopControlRealtime(): void {
  if (controlPollTimer) {
    clearInterval(controlPollTimer);
    controlPollTimer = null;
  }
}

/** Gỡ realtime control subscription — gọi từ lock path cùng clearV3Runtime. */
export function stopV3ControlRealtime(): void {
  stopControlRealtime();
}

export { clearPrekeyVaults, clearLocalContentKeys };

