import { createClient } from "@/lib/supabase/client";
import {
  exportPublicKeyJwk,
  publicKeyFingerprint,
  samePublicKey,
  type IdentityPublicJwk,
} from "./identity";
import { invalidatePublicKeyCache } from "./sender-key";

export async function assertIdentityReadBack(
  expected: IdentityPublicJwk,
  actual: IdentityPublicJwk | null | undefined,
): Promise<void> {
  if (!actual) throw new Error("identity publish read-back missing");
  const [expectedFingerprint, actualFingerprint] = await Promise.all([
    publicKeyFingerprint(expected),
    publicKeyFingerprint(actual),
  ]);
  if (actualFingerprint !== expectedFingerprint) {
    throw new Error("identity publish read-back mismatch");
  }
}

/** Publish own identity key: không báo thành công khi update/read-back fail. */
export async function publishIdentityKey(publicKey: CryptoKey): Promise<void> {
  const supabase = createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!user) throw new Error("Chưa đăng nhập");

  const jwk = await exportPublicKeyJwk(publicKey);
  // Update có thể fail sau khi server đã nhận: không được giữ cache cũ.
  invalidatePublicKeyCache(user.id);

  const { data: current, error: readError } = await supabase
    .from("profiles")
    .select("identity_public_key")
    .eq("id", user.id)
    .maybeSingle();
  if (readError) throw readError;
  const existing = current?.identity_public_key as
    | IdentityPublicJwk
    | null
    | undefined;
  if (existing && samePublicKey(existing, jwk)) {
    invalidatePublicKeyCache(user.id);
    return;
  }

  const { error: updateError } = await supabase
    .from("profiles")
    .update({ identity_public_key: jwk })
    .eq("id", user.id);
  if (updateError) throw updateError;

  // PostgREST/RLS có thể không error dù 0 row được update — read-back bắt
  // buộc, so fingerprint chứ không chỉ tin response của mutation.
  const { data: persisted, error: readBackError } = await supabase
    .from("profiles")
    .select("identity_public_key")
    .eq("id", user.id)
    .maybeSingle();
  if (readBackError) throw readBackError;
  const readBackJwk = persisted?.identity_public_key as
    | IdentityPublicJwk
    | null
    | undefined;
  await assertIdentityReadBack(jwk, readBackJwk);
  invalidatePublicKeyCache(user.id);
}
