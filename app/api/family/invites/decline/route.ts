import { NextRequest, NextResponse } from "next/server";
import {
  familyRpc,
  familyRpcErrorIs,
  getCaller,
  jsonError,
} from "../../_utils";

// POST /api/family/invites/decline — invitee từ chối lời mời.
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

  const { error } = await familyRpc("decide_family_invite", {
    p_invite: body.invite_id,
    p_decision: "decline",
  });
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
    return jsonError("không từ chối được lời mời", 500);
  }

  return NextResponse.json({ ok: true });
}
