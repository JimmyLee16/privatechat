import { NextRequest, NextResponse } from "next/server";
import {
  familyRpc,
  familyRpcErrorIs,
  getCaller,
  jsonError,
} from "../../_utils";

// POST /api/family/invites/accept — invitee đồng ý join family.
// RPC re-validate expiry + inviter + membership/slot rồi mới accept nguyên tử.
export async function POST(request: NextRequest) {
  const caller = await getCaller();
  if (!caller) return jsonError("unauthorized", 401);

  let body: { invite_id?: string };
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid json");
  }
  if (!body.invite_id) return jsonError("thiếu invite_id", 422);

  const { data: familyId, error } = await familyRpc<string>(
    "decide_family_invite",
    { p_invite: body.invite_id, p_decision: "accept" },
  );
  if (error) {
    if (familyRpcErrorIs(error, "unauthorized")) {
      return jsonError("unauthorized", 401);
    }
    if (familyRpcErrorIs(error, "not_found")) {
      return jsonError("không tìm thấy lời mời", 404);
    }
    if (familyRpcErrorIs(error, "already_decided")) {
      return jsonError("lời mời đã được xử lý", 409);
    }
    if (familyRpcErrorIs(error, "invite_expired")) {
      return jsonError("lời mời đã hết hạn", 410);
    }
    if (familyRpcErrorIs(error, "inviter_revoked")) {
      return jsonError("người mời không còn quyền mời vào gia đình này", 403);
    }
    if (familyRpcErrorIs(error, "slot_taken")) {
      return jsonError("gia đình đã có Bố/Mẹ", 409);
    }
    if (
      familyRpcErrorIs(error, "already_member") ||
      familyRpcErrorIs(error, "membership_conflict") ||
      familyRpcErrorIs(error, "invalid_invite")
    ) {
      return jsonError("bạn đã thuộc một gia đình", 409);
    }
    return jsonError("không tham gia được gia đình", 500);
  }
  if (!familyId) return jsonError("không tham gia được gia đình", 500);

  return NextResponse.json({ ok: true, family_id: familyId });
}
