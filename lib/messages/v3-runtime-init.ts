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
  return "ready";
}

export { clearPrekeyVaults, clearLocalContentKeys };

