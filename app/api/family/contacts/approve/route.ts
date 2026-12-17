import { NextRequest, NextResponse } from "next/server";
import {
  familyRpc,
  familyRpcErrorIs,
  getCaller,
  jsonError,
} from "../../_utils";

// POST /api/family/contacts/approve — parent duyệt contact_request.
// Toàn bộ state transition + provenance + mirror consent nằm trong một DB
// transaction; route chỉ validate input và giữ HTTP error mapping cho UI.
export async function POST(request: NextRequest) {
  const caller = await getCaller();
  if (!caller) return jsonError("unauthorized", 401);

  let body: { request_id?: string };
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid json");
  }
  if (!body.request_id) return jsonError("thiếu request_id", 422);

  const { error } = await familyRpc("decide_contact_request", {
    p_request_id: body.request_id,
    p_decision: "approve",
  });
  if (error) {
    if (familyRpcErrorIs(error, "unauthorized")) {
      return jsonError("unauthorized", 401);
    }
    if (familyRpcErrorIs(error, "not_found")) {
      return jsonError("không tìm thấy yêu cầu", 404);
    }
    if (familyRpcErrorIs(error, "not_parent")) {
      return jsonError("bạn không phải phụ huynh của bé này", 403);
    }
    if (familyRpcErrorIs(error, "invalid_provenance")) {
      return jsonError("yêu cầu không hợp lệ cho cuộc trò chuyện này", 403);
    }
    if (familyRpcErrorIs(error, "already_decided")) {
      return jsonError("yêu cầu đã được xử lý", 409);
    }
    if (familyRpcErrorIs(error, "consent_conflict")) {
      return jsonError("yêu cầu đã bị từ chối ở phía còn lại", 409);
    }
    return jsonError("cập nhật thất bại", 500);
  }

  return NextResponse.json({ ok: true });
}
