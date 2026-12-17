// Smoke test audience backfill — chạy: npx tsx scripts/smoke-audience-sync.ts
// Scenario: con có sender key wrap cho self + parent A; parent B join sau →
// con self-unwrap → wrap bù cho B (đúng path syncAudienceBackfill dùng) →
// B unwrap được bằng priv của mình + pub của con. M5-B mở rộng: member C join
// conv muộn (nhiều key_version → wrap bù mọi version → đọc cả history) +
// member D enroll pubkey muộn → wrap bù. Chỉ đụng crypto thuần
// (identity.ts + audience.ts — không Supabase/React → chạy node được).
// NOTE: thứ tự ghi meta của syncAudienceIfNeeded (M5-A — chỉ setMeta SAU
// rotate thành công / pk-conflict 23505 / nhánh !mine) không simulate được ở
// đây vì cần mock Supabase + Dexie — verify bằng code review + tsc.

import assert from "node:assert";
import {
  generateIdentityKeyPair,
  exportPublicKeyJwk,
} from "../lib/crypto/identity";
import { wrapKey, unwrapKey } from "../lib/crypto/audience";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);

async function main() {
  const CONV = "conv-smoke-1";
  // Sender key raw — bản production là AES-GCM-256 extractable, raw 32B.
  const senderRaw = crypto.getRandomValues(new Uint8Array(32));
  const senderRawV2 = crypto.getRandomValues(new Uint8Array(32));

  const child = await generateIdentityKeyPair();
  const parentA = await generateIdentityKeyPair();
  const parentB = await generateIdentityKeyPair();
  const memberC = await generateIdentityKeyPair();
  const memberD = await generateIdentityKeyPair();
  const childPub = await exportPublicKeyJwk(child.publicKey);
  const pubA = await exportPublicKeyJwk(parentA.publicKey);
  const pubB = await exportPublicKeyJwk(parentB.publicKey);
  const pubC = await exportPublicKeyJwk(memberC.publicKey);
  const pubD = await exportPublicKeyJwk(memberD.publicKey);

  // ── T0: con tạo key v1 khi family chỉ có parent A → audience {self, A} ────
  const rowSelf = await wrapKey(child.privateKey, childPub, senderRaw, CONV);
  const rowA = await wrapKey(child.privateKey, pubA, senderRaw, CONV);
  assert.deepEqual(
    await unwrapKey(
      parentA.privateKey,
      childPub,
      rowA.wrappedKey,
      rowA.iv,
      CONV,
    ),
    senderRaw,
  );
  ok("parent A unwrap key ban đầu");

  // ── Rotate v2 (vd. member bị kick) — audience lúc đó {self, A} ────────────
  const rowSelfV2 = await wrapKey(child.privateKey, childPub, senderRawV2, CONV);
  const rowAV2 = await wrapKey(child.privateKey, pubA, senderRawV2, CONV);
  assert.deepEqual(
    await unwrapKey(parentA.privateKey, childPub, rowAV2.wrappedKey, rowAV2.iv, CONV),
    senderRawV2,
  );
  ok("rotate v2: parent A unwrap version mới (v1 rows giữ nguyên)");

  // ── T1: parent B join SAU → backfill: con self-unwrap → wrap cho B ─────────
  const recovered = await unwrapKey(
    child.privateKey,
    childPub,
    rowSelf.wrappedKey,
    rowSelf.iv,
    CONV,
  );
  assert.deepEqual(recovered, senderRaw);
  ok("con self-unwrap recover sender key (ECDH priv+own pub)");

  const rowB = await wrapKey(child.privateKey, pubB, recovered, CONV);
  assert.deepEqual(
    await unwrapKey(
      parentB.privateKey,
      childPub,
      rowB.wrappedKey,
      rowB.iv,
      CONV,
    ),
    senderRaw,
  );
  ok("parent B unwrap key sau backfill — đọc được cả history cùng version");

  // ── T2 (M5-B): member C join conv muộn → backfill wrap MỌI version ────────
  // (desired đổi → fingerprint đổi → owner self-unwrap v1+v2 → wrap cho C —
  // quyết định sản phẩm: member mới đọc được history, docs/crypto.md).
  const recV1 = await unwrapKey(
    child.privateKey,
    childPub,
    rowSelf.wrappedKey,
    rowSelf.iv,
    CONV,
  );
  const recV2 = await unwrapKey(
    child.privateKey,
    childPub,
    rowSelfV2.wrappedKey,
    rowSelfV2.iv,
    CONV,
  );
  const rowCv1 = await wrapKey(child.privateKey, pubC, recV1, CONV);
  const rowCv2 = await wrapKey(child.privateKey, pubC, recV2, CONV);
  assert.deepEqual(
    await unwrapKey(memberC.privateKey, childPub, rowCv1.wrappedKey, rowCv1.iv, CONV),
    senderRaw,
  );
  assert.deepEqual(
    await unwrapKey(memberC.privateKey, childPub, rowCv2.wrappedKey, rowCv2.iv, CONV),
    senderRawV2,
  );
  ok("member C join muộn — backfill wrap v1+v2 → đọc được cả history");

  // ── T3 (M5-B): member D là member sẵn nhưng CHƯA publish pubkey khi key
  // tạo (không có wrap row nào) → enroll sau → backfill wrap bù ──────────────
  const rowD = await wrapKey(child.privateKey, pubD, recV2, CONV);
  assert.deepEqual(
    await unwrapKey(memberD.privateKey, childPub, rowD.wrappedKey, rowD.iv, CONV),
    senderRawV2,
  );
  ok("member D enroll pubkey muộn — wrap bù sau enroll → unwrap được");

  // ── Negative: B giải row của A (sai cặp ECDH) phải fail ────────────────────
  await assert.rejects(() =>
    unwrapKey(parentB.privateKey, childPub, rowA.wrappedKey, rowA.iv, CONV),
  );
  ok("parent B KHÔNG mở được row wrap cho A (pairwise đúng cặp)");

  // ── Negative: member C giải row của D (cross-audience) phải fail ──────────
  await assert.rejects(() =>
    unwrapKey(memberC.privateKey, childPub, rowD.wrappedKey, rowD.iv, CONV),
  );
  ok("member C KHÔNG mở được row wrap cho D (cross-member deny)");

  // ── Negative: peer ngoài (priv không thuộc cặp ECDH) → fail ────────────────
  const stranger = await generateIdentityKeyPair();
  await assert.rejects(() =>
    unwrapKey(stranger.privateKey, childPub, rowB.wrappedKey, rowB.iv, CONV),
  );
  ok("người ngoài không unwrap được row của B");

  console.log(`\n${n}/9 audience backfill checks pass`);
}

void main();
