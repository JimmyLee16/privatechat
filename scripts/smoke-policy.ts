// Smoke test M2-PR6 explicit degraded policy — state machine transitions,
// one-shot consume, scope binding, expiry, send gate, responder detection.
// Chạy: npx tsx scripts/smoke-policy.ts
import {
  evaluateBundleForInitiation,
  createDegradedDecisionRequest,
  confirmDegradedBootstrap,
  declineDegradedBootstrap,
  supersedeByFullBundle,
  consumeDegradedConfirmation,
  expireIfNeeded,
  degradedMarkerFromInitHeader,
  sendGateDecision,
  DEGRADED_DECISION_TTL_MS,
  DEGRADED_CONFIRM_CONSUME_TTL_MS,
  type DegradedDecisionRequest,
} from "../lib/crypto/policy";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failed++;
    console.error(`FAIL  ${name}`);
  }
}

function expectThrow(name: string, fn: () => unknown, code?: string) {
  try {
    fn();
    failed++;
    console.error(`FAIL  ${name} — expected throw nhưng không throw`);
  } catch (e) {
    const err = e as { code?: string };
    if (code && err.code !== code) {
      failed++;
      console.error(`FAIL  ${name} — code ${err.code} ≠ ${code}`);
    } else {
      passed++;
      console.log(`  ok  ${name}`);
    }
  }
}

const NOW = 1_700_000_000_000;
const scope = {
  targetAccount: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  targetDevice: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  spkId: "spk-0001",
};

function makeReq(now = NOW): DegradedDecisionRequest {
  return createDegradedDecisionRequest({
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    initiatorDevice: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    ...scope,
    now,
  });
}

function main() {
  console.log("POLICY — bundle evaluation + không auto degraded");

  check(
    "bundle có OPK → full",
    evaluateBundleForInitiation({ opk: { id: "x" } }) === "full",
  );
  check(
    "bundle thiếu OPK → degraded-decision-required (KHÔNG auto)",
    evaluateBundleForInitiation({ opk: null }) === "degraded-decision-required",
  );
  check(
    "send gate: full bundle không cần decision",
    sendGateDecision({ bundleClass: "full", degradedRequest: null, now: NOW }) === "allowed-full",
  );
  check(
    "send gate: thiếu OPK + chưa có request → blocked",
    sendGateDecision({ bundleClass: "degraded-decision-required", degradedRequest: null, now: NOW }) ===
      "blocked-decision-pending",
  );
  check(
    "send gate: request pending → blocked-decision-pending",
    sendGateDecision({ bundleClass: "degraded-decision-required", degradedRequest: makeReq(), now: NOW }) ===
      "blocked-decision-pending",
  );

  console.log("POLICY — transitions");

  // ── confirm → consume happy path ─────────────────────────────────────
  {
    const req = makeReq();
    const confirmed = confirmDegradedBootstrap(req, NOW + 1000);
    check("pending → confirmed", confirmed.status === "confirmed");
    check(
      "send gate: confirmed → allowed-degraded",
      sendGateDecision({ bundleClass: "degraded-decision-required", degradedRequest: confirmed, now: NOW + 1000 }) ===
        "allowed-degraded",
    );
    const { consumed, marker } = consumeDegradedConfirmation(confirmed, scope, NOW + 2000);
    check("confirmed → consumed one-shot", consumed.status === "consumed");
    check("marker reason missing-opk", marker.reason === "missing-opk");
    check("marker bind confirmation id", marker.confirmationId === req.id);
    check("marker bind scope", marker.targetDevice === scope.targetDevice && marker.spkId === scope.spkId);
    // Consume lần hai → fail.
    expectThrow(
      "consume lần hai → policy-confirmation-consumed",
      () => consumeDegradedConfirmation(consumed, scope, NOW + 3000),
      "policy-confirmation-consumed",
    );
  }

  // ── decline terminal ─────────────────────────────────────────────────
  {
    const req = makeReq();
    const declined = declineDegradedBootstrap(req, NOW + 1000);
    check("pending → declined", declined.status === "declined");
    check(
      "send gate: declined → blocked",
      sendGateDecision({ bundleClass: "degraded-decision-required", degradedRequest: declined, now: NOW + 1000 }) ===
        "blocked-declined-or-expired",
    );
    expectThrow(
      "không confirm được sau decline",
      () => confirmDegradedBootstrap(declined, NOW + 2000),
      "policy-transition-invalid",
    );
  }

  // ── expiry ───────────────────────────────────────────────────────────
  {
    const req = makeReq();
    const afterTtl = expireIfNeeded(req, NOW + DEGRADED_DECISION_TTL_MS + 1);
    check("pending quá TTL → expired", afterTtl.status === "expired");
    expectThrow(
      "không confirm được sau expired",
      () => confirmDegradedBootstrap(afterTtl, NOW + DEGRADED_DECISION_TTL_MS + 2),
      "policy-transition-invalid",
    );
    check(
      "send gate: expired → blocked",
      sendGateDecision({ bundleClass: "degraded-decision-required", degradedRequest: afterTtl, now: NOW }) ===
        "blocked-declined-or-expired",
    );
    // Confirmed nhưng không consume trong consume-TTL → expired.
    const c = confirmDegradedBootstrap(makeReq(), NOW);
    const staleConfirm = expireIfNeeded(c, NOW + DEGRADED_CONFIRM_CONSUME_TTL_MS + 1);
    check("confirmed quá consume-TTL → expired", staleConfirm.status === "expired");
    expectThrow(
      "consume confirmation hết hạn → fail",
      () => consumeDegradedConfirmation(c, scope, NOW + DEGRADED_CONFIRM_CONSUME_TTL_MS + 1),
      "policy-confirmation-expired",
    );
  }

  // ── scope mismatch ───────────────────────────────────────────────────
  {
    const c = confirmDegradedBootstrap(makeReq(), NOW);
    expectThrow(
      "consume scope khác device → fail",
      () =>
        consumeDegradedConfirmation(
          c,
          { ...scope, targetDevice: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" },
          NOW + 1000,
        ),
      "policy-confirmation-scope-mismatch",
    );
    expectThrow(
      "consume scope khác spk → fail",
      () => consumeDegradedConfirmation(c, { ...scope, spkId: "spk-khac" }, NOW + 1000),
      "policy-confirmation-scope-mismatch",
    );
  }

  // ── supersede khi peer replenish ─────────────────────────────────────
  {
    const req = makeReq();
    const sup = supersedeByFullBundle(req);
    check("pending → superseded khi peer replenish", sup.status === "superseded");
    expectThrow(
      "không confirm được sau supersede",
      () => confirmDegradedBootstrap(sup, NOW + 1000),
      "policy-transition-invalid",
    );
    // consumed thì không supersede được nữa.
    const c = confirmDegradedBootstrap(makeReq(), NOW);
    const { consumed } = consumeDegradedConfirmation(c, scope, NOW + 500);
    expectThrow(
      "consumed không supersede được",
      () => supersedeByFullBundle(consumed),
      "policy-transition-invalid",
    );
  }

  console.log("POLICY — responder detection + input validation");

  // ── responder-side detection ─────────────────────────────────────────
  {
    const hit = degradedMarkerFromInitHeader({ spk: "spk-0001", opk: null });
    check("init header opk:null → degraded marker", hit !== null && hit.reason === "missing-opk");
    check("responder marker không có confirmation id", hit !== null && hit.confirmationId === null);
    check(
      "init header có opk → không degraded",
      degradedMarkerFromInitHeader({ spk: "spk-0001", opk: "opk-9" }) === null,
    );
  }

  // ── input validation ─────────────────────────────────────────────────
  expectThrow(
    "request thiếu id → reject",
    () =>
      createDegradedDecisionRequest({
        id: "",
        initiatorDevice: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        ...scope,
        now: NOW,
      }),
    "policy-input-invalid",
  );
  expectThrow(
    "request now invalid → reject",
    () =>
      createDegradedDecisionRequest({
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        initiatorDevice: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        ...scope,
        now: 0,
      }),
    "policy-input-invalid",
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
