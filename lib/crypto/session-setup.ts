// Session establishment orchestration (RFC 003 sec.7/8; M3-PR3).
//
// Glue thuần crypto giữa X3DH và Double Ratchet:
//   outbound (initiator): claimed bundle → verify → x3dhInitiate → drInitInitiator
//   inbound  (responder): init tuple từ first envelope → x3dhRespond → drInitResponder
//
// Module pure — không fetch/DB/storage. Persistence encrypted state thuộc
// local-state.ts (M2-PR5); wiring runtime thuộc send/receive path.

import {
  x3dhInitiate,
  x3dhRespond,
  verifyClaimedBundle,
  type ClaimedPrekeyBundle,
} from "./x3dh";
import {
  drInitInitiator,
  drInitResponder,
  type DrSessionState,
} from "./double-ratchet";
import type { IdentityPublicJwk } from "./identity";
import type { MessageV3InitFields } from "./message-v3";

export type SessionSetupErrorCode =
  | "session-setup-input-invalid"
  | "session-setup-init-mismatch";

export class SessionSetupError extends Error {
  readonly code: SessionSetupErrorCode;
  constructor(code: SessionSetupErrorCode, message: string) {
    super(message);
    this.name = "SessionSetupError";
    this.code = code;
  }
}

function fail(code: SessionSetupErrorCode, message: string): never {
  throw new SessionSetupError(code, message);
}

// ---------- outbound (initiator) ----------

export interface OutboundSessionInput {
  /** DAK private key của device đang gửi (unwrap từ device-identity). */
  ourDakPrivateKey: CryptoKey;
  /** Ephemeral keypair generate fresh cho lần initiate này — KHÔNG reuse. */
  ekPrivateKey: CryptoKey;
  ekPublicJwk: IdentityPublicJwk;
  initiatorAccount: string;
  initiatorDevice: string;
  initiatorCertCanonicalBytes: Uint8Array;
  responderCertCanonicalBytes: Uint8Array;
  /** Bundle thô claim từ server — verify trước khi dùng. */
  bundle: ClaimedPrekeyBundle;
  /** AIK public key của responder account (server-asserted pre-M5). */
  responderAikPublicKey: CryptoKey | IdentityPublicJwk;
  minimumAikEpoch?: number;
  minimumCertSerial?: number;
  minimumSpkSerial?: number;
  nowUnix: number;
}

export interface OutboundSession {
  state: DrSessionState;
  sessionId: string;
  /** Init tuple nhúng vào first message header — chỉ first message. */
  init: MessageV3InitFields;
}

/**
 * Establish outbound session mới tới một device. Verify bundle fail-closed
 * trước mọi DH — bundle malformed/degraded ngoài policy phải reject trước
 * (degraded policy quyết định ở tầng caller theo M2-PR6).
 */
export async function establishOutboundSession(
  input: OutboundSessionInput,
): Promise<OutboundSession> {
  const verified = await verifyClaimedBundle({
    bundle: input.bundle,
    aikPublicKey: input.responderAikPublicKey,
    expectedAccount: input.bundle.device.account,
    nowUnix: input.nowUnix,
    minimumAikEpoch: input.minimumAikEpoch,
    minimumCertSerial: input.minimumCertSerial,
    minimumSpkSerial: input.minimumSpkSerial,
  });
  const output = await x3dhInitiate({
    ourDakPrivateKey: input.ourDakPrivateKey,
    ekPrivateKey: input.ekPrivateKey,
    ekPublicJwk: input.ekPublicJwk,
    bundle: verified,
    initiatorAccount: input.initiatorAccount,
    initiatorDevice: input.initiatorDevice,
    initiatorCertCanonicalBytes: input.initiatorCertCanonicalBytes,
    responderCertCanonicalBytes: input.responderCertCanonicalBytes,
  });
  const state = await drInitInitiator({
    sk: output.sk,
    remoteSpkPublicJwk: verified.spk.public_key,
  });
  // sk đã tiêu hao vào root ratchet — xoá copy trung gian.
  output.sk.fill(0);
  return {
    state,
    sessionId: output.sessionId,
    init: {
      ek: input.ekPublicJwk,
      spk: verified.spk.id,
      opk: verified.opk?.id ?? null,
    },
  };
}

// ---------- inbound (responder) ----------

export interface InboundSessionInput {
  ourDakPrivateKey: CryptoKey;
  /** SPK private key tương ứng spk id trong init tuple. */
  ourSpkPrivateKey: CryptoKey;
  /** OPK private key nếu init tuple claim OPK — null nếu session không OPK. */
  ourOpkPrivateKey: CryptoKey | null;
  /** SPK keypair public half — DR responder bootstrap cần nguyên pair. */
  ourSpkPublicKey: CryptoKey;
  initiatorDakPublicJwk: IdentityPublicJwk;
  /** Init tuple parse từ first envelope header. */
  init: MessageV3InitFields;
  initiatorAccount: string;
  initiatorDevice: string;
  responderAccount: string;
  responderDevice: string;
  initiatorCertCanonicalBytes: Uint8Array;
  responderCertCanonicalBytes: Uint8Array;
  /** Ratchet public key của initiator trong first message header (rpk field —
   *  khác với ek của X3DH; là DR ratchet key sau bootstrap). */
  initiatorRatchetPublicJwk: IdentityPublicJwk;
}

export interface InboundSession {
  state: DrSessionState;
  sessionId: string;
}

/**
 * Establish inbound session khi nhận first envelope có init tuple.
 * Fail-closed: opk consistency giữa init tuple và private key availability
 * phải khớp — thiếu OPK private trong khi tuple claim OPK là lỗi.
 */
export async function establishInboundSession(
  input: InboundSessionInput,
): Promise<InboundSession> {
  if (input.init.opk !== null && input.ourOpkPrivateKey === null) {
    return fail(
      "session-setup-init-mismatch",
      "Init tuple claim OPK nhưng không có OPK private key tương ứng",
    );
  }
  if (input.init.opk === null && input.ourOpkPrivateKey !== null) {
    return fail(
      "session-setup-init-mismatch",
      "Init tuple không dùng OPK nhưng caller truyền OPK private key",
    );
  }
  const output = await x3dhRespond({
    ourDakPrivateKey: input.ourDakPrivateKey,
    ourSpkPrivateKey: input.ourSpkPrivateKey,
    ourOpkPrivateKey: input.ourOpkPrivateKey,
    initiatorDakPublicJwk: input.initiatorDakPublicJwk,
    ekPublicJwk: input.init.ek,
    spkId: input.init.spk,
    opkId: input.init.opk,
    initiatorAccount: input.initiatorAccount,
    initiatorDevice: input.initiatorDevice,
    responderAccount: input.responderAccount,
    responderDevice: input.responderDevice,
    initiatorCertCanonicalBytes: input.initiatorCertCanonicalBytes,
    responderCertCanonicalBytes: input.responderCertCanonicalBytes,
  });
  const state = await drInitResponder({
    sk: output.sk,
    spkKeypair: {
      privateKey: input.ourSpkPrivateKey,
      publicKey: input.ourSpkPublicKey,
    },
    initiatorRatchetPublicJwk: input.initiatorRatchetPublicJwk,
  });
  output.sk.fill(0);
  return { state, sessionId: output.sessionId };
}
