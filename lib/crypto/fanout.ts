// Fan-out encryption orchestration cho v3 send path (RFC 003 sec.8/9; M3-PR3).
//
// Cho một logical message: encrypt một bản per recipient device bằng DR
// session của device-pair đó, seal envelope v3 với AAD bind recipient device.
// Output = envelopes map upload qua msg_insert_guarded_v3.
//
// Module pure — session state truyền vào/trả ra tường minh, persistence là
// trách nhiệm caller (local-state.ts crash-safe journal).

import { drDeriveSendKey, type DrSessionState } from "./double-ratchet";
import {
  sealMessageV3,
  type MessageV3AadBinding,
  type MessageV3HeaderParams,
} from "./message-v3";
import type { EnvelopeV3Options } from "./envelope-v3";
import { randomBytes } from "./encoding";

export type FanoutErrorCode = "fanout-input-invalid" | "fanout-session-missing";

export class FanoutError extends Error {
  readonly code: FanoutErrorCode;
  constructor(code: FanoutErrorCode, message: string) {
    super(message);
    this.name = "FanoutError";
    this.code = code;
  }
}

function fail(code: FanoutErrorCode, message: string): never {
  throw new FanoutError(code, message);
}

/** Session của một recipient device + cờ first-message (init tuple pending). */
export interface FanoutSessionEntry {
  deviceId: string;
  accountId: string;
  sessionId: string;
  state: DrSessionState;
  /** Init tuple chỉ nhúng vào message ĐẦU TIÊN của session. Caller phải clear
   *  sau khi message đầu journal thành công (đã persist ciphertext). */
  pendingInit: MessageV3HeaderParams["init"] | null;
}

export interface FanoutEncryptInput {
  plaintext: Uint8Array;
  /** Sender binding identity — conv/msg/device ids cho AAD. */
  conv: string;
  msg: string;
  senderAccount: string;
  senderDevice: string;
  messageType: string;
  /** Sessions keyed theo recipient deviceId — phải cover đúng set recipient. */
  sessions: readonly FanoutSessionEntry[];
  suite: string;
  /** Envelope kind — default "msg". Control channel (M3-PR6) truyền "control":
   *  caller bind conv=NIL_UUID + msg=control-id random ổn định per logical
   *  control message + messageType="control" (không có conversation semantics). */
  kind?: "msg" | "control";
}

export interface FanoutDeviceResult {
  deviceId: string;
  envelope: Uint8Array;
  /** State sau encrypt — caller persist thay thế state cũ (ratchet advanced). */
  newState: DrSessionState;
  /** true nếu message này carry init tuple (first message của session). */
  carriedInit: boolean;
}

export interface FanoutEncryptResult {
  envelopes: FanoutDeviceResult[];
}

/**
 * Encrypt fan-out. ATOMIC-ISH semantics: nếu bất kỳ device nào fail thì throw
 * — caller KHÔNG được upload partial fan-out vì exact-set match server sẽ
 * reject, và retry phải produce byte-identical envelopes (journal contract).
 *
 * Counter safety: drEncrypt mutate copy của state truyền vào? KHÔNG — state
 * được mutate in-place theo thiết kế của double-ratchet.ts, nên caller phải
 * persist newState trước khi upload (journal), nếu không retry sẽ reuse
 * counter → hai ciphertext khác nhau cho cùng logical message = conflict.
 */
export async function encryptFanout(
  input: FanoutEncryptInput,
  options: EnvelopeV3Options = {},
): Promise<FanoutEncryptResult> {
  if (input.sessions.length === 0) {
    return fail("fanout-input-invalid", "Recipient session set rỗng");
  }
  if (input.plaintext.length === 0) {
    return fail("fanout-input-invalid", "Plaintext rỗng");
  }
  const seen = new Set<string>();
  const envelopes: FanoutDeviceResult[] = [];
  for (const session of input.sessions) {
    if (seen.has(session.deviceId)) {
      return fail(
        "fanout-input-invalid",
        `Duplicate recipient device ${session.deviceId}`,
      );
    }
    seen.add(session.deviceId);
    // mk là AEAD key DUY NHẤT — envelope layer encrypt với sec.9.2 AAD
    // binding; không có nested encryption.
    const { header, mk } = await drDeriveSendKey(session.state);
    const binding: MessageV3AadBinding = {
      conv: input.conv,
      msg: input.msg,
      senderAccount: input.senderAccount,
      senderDevice: input.senderDevice,
      recipientAccount: session.accountId,
      recipientDevice: session.deviceId,
      messageType: input.messageType,
    };
    const sealed = await sealMessageV3(
      {
        suite: input.suite,
        key: mk,
        nonce: randomBytes(12),
        plaintext: input.plaintext,
        header: {
          sessionId: session.sessionId,
          ratchet: header,
          init: session.pendingInit ?? undefined,
          // Crypto-sender thật — backfill re-encrypt khác author gốc (M3-PR5).
          sender: { account: input.senderAccount, device: input.senderDevice },
          kind: input.kind ?? "msg",
        },
        binding,
      },
      options,
    );
    mk.fill(0);
    envelopes.push({
      deviceId: session.deviceId,
      envelope: sealed.envelope,
      newState: session.state,
      carriedInit: session.pendingInit !== null,
    });
  }
  return { envelopes };
}
