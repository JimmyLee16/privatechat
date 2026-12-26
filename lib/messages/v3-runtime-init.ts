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
import { cacheV3LocalStateKey } from "./v3-send";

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
  return "ready";
}
