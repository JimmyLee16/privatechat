import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
  WEBAUTHN_ORIGIN,
  WEBAUTHN_RP_ID,
} from "@/lib/keys/config";
import {
  bumpCredentialCounter,
  consumeChallenge,
  getCredentialById,
} from "@/lib/keys/webauthn-db";
import { pgByteaToBytes } from "@/lib/crypto/encoding";
import { issueBackupTicket } from "@/lib/keys/backup-ticket";
import { webauthnEnvGuard } from "@/lib/webauthn-env";

export const runtime = "nodejs";

interface Body {
  /** AuthenticationResponseJSON — client ĐÃ strip clientExtensionResults.prf
   *  (PRF output không bao giờ lên server — spec §WebAuthn/PRF unlock). */
  assertion: AuthenticationResponseJSON;
}

/**
 * POST /api/webauthn/unlock/verify
 * Verify assertion signature + counter (simplewebauthn tự reject counter
 * regression) → bump counter → phát backup ticket (5') cho /api/keys/backup.
 */
export async function POST(req: Request) {
  try {
    // M14: fail-fast khi WEBAUTHN_RP_ID/ORIGIN thiếu/sai.
    const envErr = webauthnEnvGuard();
    if (envErr) return envErr;

    const user = await requireSessionUser();
    if (!user) return jsonError("unauthorized", 401);

    let body: Body;
    try {
      body = (await req.json()) as Body;
    } catch {
      return jsonError("invalid json", 400);
    }
    const assertion = body?.assertion;
    if (!assertion?.id || !assertion.response) {
      return jsonError("missing assertion", 400);
    }

    const admin = createAdminClient();
    const credRow = await getCredentialById(admin, user.id, assertion.id);
    if (!credRow) return jsonError("unknown credential", 400);

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: assertion,
        // Delete-on-use single-use challenge (TTL check trong query).
        expectedChallenge: consumeChallenge(admin, user.id, "authentication"),
        expectedOrigin: WEBAUTHN_ORIGIN,
        expectedRPID: WEBAUTHN_RP_ID,
        credential: {
          id: assertion.id,
          publicKey: pgByteaToBytes(credRow.public_key),
          counter: credRow.counter,
          transports: credRow.transports ?? undefined,
        },
        requireUserVerification: true,
      });
    } catch (e) {
      // Counter regression ("counter was lower than expected") cũng rơi vào đây —
      // possible cloned authenticator → reject.
      console.warn("[webauthn/unlock/verify] assertion rejected", e);
      return jsonError("verification failed", 400);
    }
    if (!verification.verified) return jsonError("verification failed", 400);

    // Conditional UPDATE monotonic: request thắng race ghi trước; assertion
    // còn lại (counter cũ/bằng) bị reject và KHÔNG nhận backup ticket.
    const counterAdvanced = await bumpCredentialCounter(
      admin,
      credRow.id,
      verification.authenticationInfo.newCounter,
    );
    if (!counterAdvanced) return jsonError("counter_regression", 400);

    const ticket = issueBackupTicket(user.id, { credentialId: assertion.id });
    return jsonNoStore({ verified: true, ticket });
  } catch (e) {
    console.error("[webauthn/unlock/verify]", e);
    return jsonError("internal", 500);
  }
}
