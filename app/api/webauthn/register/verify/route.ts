import { verifyRegistrationResponse } from "@simplewebauthn/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
  WEBAUTHN_ORIGIN,
  WEBAUTHN_RP_ID,
} from "@/lib/keys/config";
import {
  consumeChallenge,
  credentialIdToBytea,
  getCredentialById,
  insertCredential,
} from "@/lib/keys/webauthn-db";
import { bytesToPgBytea } from "@/lib/crypto/encoding";
import { issueBackupTicket } from "@/lib/keys/backup-ticket";
import { webauthnEnvGuard } from "@/lib/webauthn-env";

export const runtime = "nodejs";

interface Body {
  /** RegistrationResponseJSON từ startAuthentication — client đã strip
   *  clientExtensionResults.prf (PRF output không bao giờ lên server). */
  attestation: RegistrationResponseJSON;
  deviceLabel?: string;
}

/**
 * POST /api/webauthn/register/verify
 * verify attestation → insert webauthn_credentials → trả backup ticket
 * (scope 'backup', 5') để client PUT wrapped identity key ngay sau enroll.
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
    if (!body?.attestation?.id || !body.attestation.response) {
      return jsonError("missing attestation", 400);
    }

    const admin = createAdminClient();

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.attestation,
        // Delete-on-use: challenge chỉ đúng 1 lần, kể cả verify fail.
        expectedChallenge: consumeChallenge(admin, user.id, "registration"),
        expectedOrigin: WEBAUTHN_ORIGIN,
        expectedRPID: WEBAUTHN_RP_ID,
        requireUserVerification: true,
      });
    } catch (e) {
      console.warn("[webauthn/register/verify] attestation rejected", e);
      return jsonError("verification failed", 400);
    }
    if (!verification.verified || !verification.registrationInfo) {
      return jsonError("verification failed", 400);
    }

    const cred = verification.registrationInfo.credential;

    // Không insert trùng credential (retry/refresh an toàn).
    const existing = await getCredentialById(admin, user.id, cred.id);
    if (!existing) {
      await insertCredential(admin, {
        user_id: user.id,
        credential_id: credentialIdToBytea(cred.id),
        public_key: bytesToPgBytea(cred.publicKey),
        counter: cred.counter,
        transports: body.attestation.response.transports ?? null,
        device_name: body.deviceLabel ?? null,
      });
    }

    const ticket = issueBackupTicket(user.id, { credentialId: cred.id });
    return jsonNoStore({
      verified: true,
      credentialId: cred.id,
      ticket,
    });
  } catch (e) {
    console.error("[webauthn/register/verify]", e);
    return jsonError("internal", 500);
  }
}
