// Registry invariant self-test — pure data validation, browser-compatible,
// không key material, không crypto operation. Dùng cho smoke scripts/dev
// console; KHÔNG wire vào runtime send/read path ở milestone này.

import {
  SUITE_ID_RESERVED_INVALID,
  getSuiteById,
  getSuiteByNumericId,
  listSuites,
  requireSuite,
} from "./registry";
import { SuiteError, SUITE_LIFECYCLE_TRANSITIONS } from "./types";

export interface SuiteSelfTestResult {
  ok: boolean;
  checks: readonly string[];
  failures: readonly string[];
}

/**
 * Kiểm tra bất biến của registry. Trả kết quả thay vì throw để smoke script
 * log được toàn bộ failures một lần.
 */
export function runSuiteRegistrySelfTest(): SuiteSelfTestResult {
  const checks: string[] = [];
  const failures: string[] = [];
  const fail = (msg: string) => failures.push(msg);
  const pass = (msg: string) => checks.push(msg);

  const entries = listSuites();

  // 1. Registry không rỗng.
  if (entries.length === 0) fail("registry rỗng");
  else pass(`registry có ${entries.length} entries`);

  // 2. Numeric/string ID unique; 0x0000 không được gán.
  const numericSeen = new Set<number>();
  const stringSeen = new Set<string>();
  for (const entry of entries) {
    if (numericSeen.has(entry.numericId)) {
      fail(`numericId trùng: 0x${entry.numericId.toString(16)}`);
    }
    if (stringSeen.has(entry.id)) fail(`string id trùng: ${entry.id}`);
    numericSeen.add(entry.numericId);
    stringSeen.add(entry.id);
    if (entry.numericId === SUITE_ID_RESERVED_INVALID) {
      fail(`0x0000 reserved bị gán cho ${entry.id}`);
    }
    if (
      !Number.isInteger(entry.numericId) ||
      entry.numericId < 0 ||
      entry.numericId > 0xffff
    ) {
      fail(`${entry.id}: numericId không phải u16`);
    }
  }
  pass("numeric/string IDs unique, 0x0000 reserved");

  // 3. Entries frozen (immutable shape).
  for (const entry of entries) {
    if (!Object.isFrozen(entry)) fail(`${entry.id}: entry không frozen`);
    if (!Object.isFrozen(entry.establishment)) {
      fail(`${entry.id}: establishment không frozen`);
    }
    if (!Object.isFrozen(entry.kdf)) fail(`${entry.id}: kdf không frozen`);
    if (!Object.isFrozen(entry.aead)) fail(`${entry.id}: aead không frozen`);
    if (!Object.isFrozen(entry.publicKeyFormats)) {
      fail(`${entry.id}: publicKeyFormats không frozen`);
    }
  }
  pass("entries deep-frozen");

  // 4. Rank unique và dương (monotonic ordering cố định).
  const ranks = new Set<number>();
  for (const entry of entries) {
    if (ranks.has(entry.rank)) fail(`rank trùng: ${entry.rank}`);
    if (!(entry.rank > 0)) fail(`${entry.id}: rank không dương`);
    ranks.add(entry.rank);
  }
  pass("ranks unique/positive");

  // 5. Shape tối thiểu hợp lệ.
  for (const entry of entries) {
    if (!entry.id.startsWith("PC-")) fail(`${entry.id}: prefix lạ`);
    if (!(entry.aead.nonceBytes >= 8)) {
      fail(`${entry.id}: nonceBytes quá nhỏ`);
    }
    if (!(entry.aead.tagBytes >= 12)) {
      fail(`${entry.id}: tagBytes quá nhỏ`);
    }
    if (!entry.kdf.transcriptVersion.includes("/")) {
      fail(`${entry.id}: transcriptVersion không versioned`);
    }
    if (entry.wireEnvelope === 3 && entry.legacyReadEnvelopes) {
      fail(`${entry.id}: v3 suite không nên có legacyReadEnvelopes`);
    }
    if (!entry.introducedIn) fail(`${entry.id}: thiếu introducedIn`);
  }
  pass("entry shapes hợp lệ");

  // 6. Lookup round-trip nhất quán.
  for (const entry of entries) {
    if (getSuiteByNumericId(entry.numericId) !== entry) {
      fail(`${entry.id}: lookup numeric không identity-equal`);
    }
    if (getSuiteById(entry.id) !== entry) {
      fail(`${entry.id}: lookup string không identity-equal`);
    }
  }
  pass("lookups nhất quán");

  // 7. Fail-closed behavior: unknown/forbidden/draft phải throw SuiteError.
  const mustThrow = (
    label: string,
    fn: () => unknown,
    code?: string,
  ): void => {
    try {
      fn();
      fail(`${label}: không throw`);
    } catch (err) {
      if (!(err instanceof SuiteError)) {
        fail(`${label}: throw không phải SuiteError`);
      } else if (code && err.code !== code) {
        fail(`${label}: code ${err.code} != ${code}`);
      }
    }
  };
  mustThrow("unknown numeric", () => requireSuite(0xffff, "read"), "suite-unknown");
  mustThrow("reserved 0x0000", () => requireSuite(0x0000, "read"), "suite-unknown");
  mustThrow("unknown string", () => requireSuite("PC-ZZ", "read"), "suite-unknown");
  for (const entry of entries) {
    if (entry.lifecycle === "draft") {
      mustThrow(`${entry.id} draft read`, () => requireSuite(entry, "read"), "suite-draft");
      mustThrow(`${entry.id} draft write`, () => requireSuite(entry, "write"), "suite-draft");
    }
    if (entry.lifecycle === "forbidden") {
      mustThrow(`${entry.id} forbidden`, () => requireSuite(entry, "read"), "suite-forbidden");
    }
  }
  pass("fail-closed resolution");

  // 8. Lifecycle transition matrix: forbidden terminal, self-transition cấm.
  const lifecycles = Object.keys(
    SUITE_LIFECYCLE_TRANSITIONS,
  ) as (keyof typeof SUITE_LIFECYCLE_TRANSITIONS)[];
  if (SUITE_LIFECYCLE_TRANSITIONS.forbidden.length !== 0) {
    fail("forbidden không terminal");
  }
  for (const lc of lifecycles) {
    if (SUITE_LIFECYCLE_TRANSITIONS[lc].includes(lc)) {
      fail(`${lc}: self-transition được cho phép`);
    }
  }
  pass("lifecycle transition matrix hợp lệ");

  // 9. Có đúng một write-preferred/write-required hiện tại (PC-C1 giai đoạn này).
  const writeSuites = entries.filter(
    (entry) =>
      entry.lifecycle === "write-preferred" || entry.lifecycle === "write-required",
  );
  if (writeSuites.length === 0) fail("không có write suite nào");
  else pass(`write suites: ${writeSuites.map((s) => s.id).join(",")}`);

  return Object.freeze({
    ok: failures.length === 0,
    checks: Object.freeze(checks),
    failures: Object.freeze(failures),
  });
}

/** Throw nếu invariant vi phạm — cho smoke scripts muốn hard-fail. */
export function assertSuiteRegistryInvariants(): void {
  const result = runSuiteRegistrySelfTest();
  if (!result.ok) {
    throw new SuiteError(
      "suite-registry-corrupt",
      `Registry invariants vi phạm: ${result.failures.join("; ")}`,
    );
  }
}
