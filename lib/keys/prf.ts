// WebAuthn PRF extension helpers — client-safe (KHÔNG import vào route/db
// server code ngược lại; file này thuần type + encoding). Shared giữa
// use-unlock hook và settings sheets — tránh copy lặp decodePrfEval.

import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import { base64UrlToBytes } from "@/lib/crypto/encoding";

/**
 * PRF extension values trong options JSON là base64url string —
 * navigator.credentials.* cần BufferSource. Decode in-place copy trước khi
 * gọi startAuthentication/startRegistration (lib browser KHÔNG tự decode).
 *
 * Hỗ trợ cả `eval.first` lẫn `evalByCredential` — per-credential backup rows:
 * server trả {credB64url: {first: saltB64url riêng của cred đó}} khi user có
 * nhiều prf backup rows (POST /api/webauthn/unlock/options).
 */
export function decodePrfEval<
  T extends
    | PublicKeyCredentialRequestOptionsJSON
    | PublicKeyCredentialCreationOptionsJSON,
>(options: T): T {
  const prf = options.extensions?.prf;
  if (!prf) return options;
  const clone = {
    ...options,
    extensions: { ...options.extensions, prf: { ...prf } },
  };
  const prfOut = clone.extensions!.prf!;
  if (prfOut.eval?.first && typeof prfOut.eval.first === "string") {
    prfOut.eval = {
      ...prfOut.eval,
      first: base64UrlToBytes(prfOut.eval.first as unknown as string),
    };
  }
  if (prfOut.evalByCredential) {
    const next: typeof prfOut.evalByCredential = {};
    for (const [k, v] of Object.entries(prfOut.evalByCredential)) {
      next[k] = {
        ...v,
        first:
          typeof v.first === "string"
            ? base64UrlToBytes(v.first as unknown as string)
            : v.first,
      };
    }
    prfOut.evalByCredential = next;
  }
  return clone;
}

/** PRF output từ clientExtensionResults — ArrayBuffer, KHÔNG gửi server. */
export function extractPrfOutput(
  res: AuthenticationResponseJSON | RegistrationResponseJSON,
): ArrayBuffer | null {
  const first = res.clientExtensionResults?.prf?.results?.first;
  if (!first) return null;
  if (first instanceof ArrayBuffer) return first;
  if (ArrayBuffer.isView(first)) {
    return first.buffer.slice(
      first.byteOffset,
      first.byteOffset + first.byteLength,
    ) as ArrayBuffer;
  }
  return null;
}

/**
 * Strip clientExtensionResults trước khi POST — PRF output phải chết ở client.
 * (JSON.stringify của ArrayBuffer cũng ra "{}", nhưng strip tường minh cho rõ.)
 */
export function sanitizeAssertion(
  res: AuthenticationResponseJSON,
): AuthenticationResponseJSON {
  return { ...res, clientExtensionResults: {} };
}

export function sanitizeAttestation(
  res: RegistrationResponseJSON,
): RegistrationResponseJSON {
  const out = res.clientExtensionResults?.prf?.enabled
    ? { prf: { enabled: true } }
    : {};
  return { ...res, clientExtensionResults: out };
}
