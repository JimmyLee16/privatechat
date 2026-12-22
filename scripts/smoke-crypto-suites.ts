// Smoke test immutable crypto suite registry — chạy trực tiếp hoặc qua:
// npm run test:crypto
//
// Không dùng secret/key material; chỉ kiểm invariant registry trong
// lib/crypto/suites (M0-PR1/M0-PR5).

import { runSuiteRegistrySelfTest } from "../lib/crypto/suites/self-test";

const result = runSuiteRegistrySelfTest();

console.log("smoke-crypto-suites — immutable registry invariants");
for (const check of result.checks) {
  console.log(`  ✓ ${check}`);
}

if (!result.ok) {
  for (const failure of result.failures) {
    console.error(`  ✗ ${failure}`);
  }
  console.error(`${result.failures.length} registry check(s) FAILED`);
  process.exit(1);
}

console.log(`${result.checks.length}/${result.checks.length} checks passed`);
console.log("ALL PASSED");
