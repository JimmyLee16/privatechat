// Smoke test M2-PR5 encrypted local ratchet state — roundtrip, fail-closed,
// crash/counter-reservation simulation (acceptance criterion của roadmap),
// TTL prune, delete cascade. Chạy: npx tsx scripts/smoke-local-state.ts
import "fake-indexeddb/auto";
import {
  deriveLocalStateKey,
  serializeDrState,
  deserializeDrState,
  encryptRecord,
  decryptRecord,
  persistDrSession,
  loadDrSession,
  deleteDrSession,
  reserveSendCounter,
  listUnconsumedReservations,
  gapAdvanceSendingChain,
  journalIdFor,
  DR_SESSION_RECORD_AAD,
} from "../lib/crypto/local-state";
import {
  drInitInitiator,
  drInitResponder,
  drEncrypt,
  drDecrypt,
} from "../lib/crypto/double-ratchet";
import { bytesToBase64Url, utf8ToBytes } from "../lib/crypto/encoding";
import type { IdentityPublicJwk } from "../lib/crypto/identity";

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

async function expectFail(name: string, fn: () => Promise<unknown>, code?: string) {
  try {
    await fn();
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

const SESSION = "11111111-1111-4111-8111-111111111111";
const aad = utf8ToBytes("test-aad");

async function makeSessionPair() {
  const sk = crypto.getRandomValues(new Uint8Array(32));
  const spk = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const spkJwk = await crypto.subtle.exportKey("jwk", spk.publicKey);
  const spkPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: spkJwk.x!, y: spkJwk.y!, ext: true, key_ops: [] };
  const ra = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const raJwk = await crypto.subtle.exportKey("jwk", ra.publicKey);
  const raPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: raJwk.x!, y: raJwk.y!, ext: true, key_ops: [] };
  const a = await drInitInitiator({ sk, remoteSpkPublicJwk: spkPub, ratchetKeypair: ra });
  const b = await drInitResponder({ sk, spkKeypair: spk, initiatorRatchetPublicJwk: raPub });
  return { a, b };
}

async function main() {
  console.log("LS — LocalStateKey + record encryption");

  // ── 1. deriveLocalStateKey deterministic + domain separation ──────────
  const rootSecret = crypto.getRandomValues(new Uint8Array(32));
  const key1 = await deriveLocalStateKey(rootSecret);
  const key2 = await deriveLocalStateKey(rootSecret);
  const probe = utf8ToBytes("probe");
  const enc1 = await encryptRecord(key1, probe, DR_SESSION_RECORD_AAD, "x", { iv: new Uint8Array(12) });
  const dec1 = await decryptRecord(key2, enc1, DR_SESSION_RECORD_AAD, "x");
  check(
    "cùng root secret → cùng key (deterministic derivation)",
    bytesToBase64Url(dec1) === bytesToBase64Url(probe),
  );
  const otherRoot = crypto.getRandomValues(new Uint8Array(32));
  const keyOther = await deriveLocalStateKey(otherRoot);
  await expectFail(
    "wrong key → decrypt fail-closed",
    () => decryptRecord(keyOther, enc1, DR_SESSION_RECORD_AAD, "x"),
    "localstate-decrypt-failed",
  );
  await expectFail(
    "wrong id trong AAD → fail (context binding)",
    () => decryptRecord(key1, enc1, DR_SESSION_RECORD_AAD, "khac"),
    "localstate-decrypt-failed",
  );
  await expectFail(
    "wrong domain trong AAD → fail",
    () => decryptRecord(key1, enc1, "privatechat/domain-khac", "x"),
    "localstate-decrypt-failed",
  );
  await expectFail(
    "root secret ngắn → reject",
    () => deriveLocalStateKey(new Uint8Array(8)),
    "localstate-input-invalid",
  );

  console.log("LS — session persist/load roundtrip");

  // ── 2. persist/load roundtrip giữ nguyên crypto behavior ──────────────
  {
    const { a, b } = await makeSessionPair();
    // Burn vài messages để state khác initial.
    await drEncrypt(a, utf8ToBytes("warm-0"), aad);
    await drEncrypt(a, utf8ToBytes("warm-1"), aad);
    await persistDrSession(key1, SESSION, a);
    const loaded = await loadDrSession(key1, SESSION);
    check("load được session sau persist", loaded !== null);
    if (loaded) {
      const s = loaded.state;
      check("counters roundtrip", s.ns === a.ns && s.nr === a.nr && s.pn === a.pn);
      check("rk roundtrip", bytesToBase64Url(s.rk) === bytesToBase64Url(a.rk));
      check(
        "cks roundtrip",
        s.cks !== null && a.cks !== null && bytesToBase64Url(s.cks) === bytesToBase64Url(a.cks),
      );
      check("seen hashes roundtrip", s.seenRatchetPubHashes.size === a.seenRatchetPubHashes.size);
      // Quan trọng nhất: session load lại vẫn encrypt/decrypt end-to-end.
      const enc = await drEncrypt(s, utf8ToBytes("after-reload"), aad);
      const dec = await drDecrypt(b, enc.header, enc.iv, enc.ciphertext, aad);
      check(
        "session sau reload encrypt→decrypt end-to-end",
        bytesToBase64Url(dec.plaintext) === bytesToBase64Url(utf8ToBytes("after-reload")),
      );
    }
  }

  // ── 3. wrong key load → fail-closed ───────────────────────────────────
  await expectFail(
    "load bằng wrong key → fail-closed",
    () => loadDrSession(keyOther, SESSION),
    "localstate-decrypt-failed",
  );

  console.log("LS — crash/counter-reservation simulation (acceptance)");

  // ── 4. CRASH SIMULATION — acceptance criterion của M2-PR5 ─────────────
  {
    const session2 = "22222222-2222-4222-8222-222222222222";
    const { a, b } = await makeSessionPair();
    await deleteDrSession(session2); // sạch nếu rerun

    // Pipeline đúng: reserve → encrypt → persist+consume.
    const c0 = await reserveSendCounter(session2);
    check("reservation đầu tiên = counter 0", c0 === 0);
    const enc0 = await drEncrypt(a, utf8ToBytes("crash-0"), aad);
    await persistDrSession(key1, session2, a, {
      consumedJournalIds: [journalIdFor(session2, c0)],
    });
    // Deliver enc0 cho receiver — như vậy gap sau crash chỉ còn counters 1,2.
    await drDecrypt(b, enc0.header, enc0.iv, enc0.ciphertext, aad);
    check(
      "journal drain sau consume",
      (await listUnconsumedReservations(session2)).length === 0,
    );

    // Reserve counter 1 và 2, encrypt 1 trong memory nhưng CRASH trước persist
    // — cả hai reservations không bao giờ consume, state mới mất theo memory.
    const c1 = await reserveSendCounter(session2);
    const c2 = await reserveSendCounter(session2);
    check("reservations tăng dần", c1 === 1 && c2 === 2);
    // (encrypt xảy ra trong memory nhưng ta drop cả state lẫn ciphertext —
    //  mô phỏng crash sau crypto trước persist)

    // RECOVERY: load state đã persist cuối (ns=1), journal còn [1,2].
    const recovered = await loadDrSession(key1, session2);
    check("recovery load được state cuối đã persist", recovered !== null);
    if (!recovered) throw new Error("unreachable");
    const unconsumed = await listUnconsumedReservations(session2);
    check(
      "unconsumed reservations = [1,2]",
      unconsumed.length === 2 && unconsumed[0] === 1 && unconsumed[1] === 2,
    );
    check("recovered state.ns=1 (chưa advance)", recovered.state.ns === 1);

    // Gap-advance qua counters đã burn — plaintext mất nhưng chain phải khớp.
    await gapAdvanceSendingChain(recovered.state, 1, 2);
    check("sau gap-advance ns=3", recovered.state.ns === 3);
    await persistDrSession(key1, session2, recovered.state, {
      consumedJournalIds: [journalIdFor(session2, 1), journalIdFor(session2, 2)],
    });
    check(
      "journal drain sau recovery persist",
      (await listUnconsumedReservations(session2)).length === 0,
    );

    // Message kế tiếp ở counter 3 — receiver decrypt đúng vì chain positions
    // khớp (gap ở 1,2 là hợp lệ phía receiver qua skipped keys).
    const c3 = await reserveSendCounter(session2);
    check("counter kế tiếp sau recovery = 3", c3 === 3);
    const enc3 = await drEncrypt(recovered.state, utf8ToBytes("crash-3"), aad);
    check("header n của tin sau recovery = 3", enc3.header.n === 3);
    const dec3 = await drDecrypt(b, enc3.header, enc3.iv, enc3.ciphertext, aad);
    check(
      "receiver decrypt được tin sau crash+gap (skip qua 1,2)",
      bytesToBase64Url(dec3.plaintext) === bytesToBase64Url(utf8ToBytes("crash-3")),
    );
    check(
      "receiver cache skipped keys của gap",
      b.skippedKeys.size === 2,
    );

    // Divergence guard: gap-advance với fromCounter lệch state.ns → fail.
    const { a: aFresh } = await makeSessionPair();
    await expectFail(
      "gap-advance diverged (ns lệch journal) → fail-closed",
      () => gapAdvanceSendingChain(aFresh, 5, 7),
      "dr-counter-invalid",
    );
  }

  console.log("LS — skipped keys persistence + TTL");

  // ── 5. skipped keys roundtrip + TTL prune ─────────────────────────────
  {
    const session3 = "33333333-3333-4333-8333-333333333333";
    await deleteDrSession(session3);
    const { a } = await makeSessionPair();
    const fakeMk = crypto.getRandomValues(new Uint8Array(32));
    const skipId = "fakehash.7";
    await persistDrSession(key1, session3, a, {
      skippedKeysToSave: [{ id: skipId, mk: fakeMk }],
    });
    const loaded = await loadDrSession(key1, session3);
    check(
      "skipped key roundtrip hydrate vào state",
      loaded !== null &&
        loaded.state.skippedKeys.has(skipId) &&
        bytesToBase64Url(loaded.state.skippedKeys.get(skipId)!) === bytesToBase64Url(fakeMk),
    );

    // Consume: persist với consumedSkippedKeyIds → key biến mất.
    await persistDrSession(key1, session3, a, { consumedSkippedKeyIds: [skipId] });
    const after = await loadDrSession(key1, session3);
    check("skipped key drain sau consume", after !== null && !after.state.skippedKeys.has(skipId));

    // TTL: backdate createdAt xuống 15 ngày trước bằng raw IDB rồi load.
    await persistDrSession(key1, session3, a, {
      skippedKeysToSave: [{ id: "oldhash.3", mk: fakeMk }],
    });
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("privatechat-dr-local", 2);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("dr_skipped_keys", "readwrite");
      const getReq = tx.objectStore("dr_skipped_keys").get("oldhash.3");
      getReq.onsuccess = () => {
        const row = getReq.result as { createdAt: number };
        row.createdAt = Date.now() - 15 * 24 * 60 * 60 * 1000;
        tx.objectStore("dr_skipped_keys").put(row);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    const pruned = await loadDrSession(key1, session3);
    check(
      "skipped key quá TTL 14 ngày bị prune khi load",
      pruned !== null && !pruned.state.skippedKeys.has("oldhash.3"),
    );
  }

  // ── 6. delete cascade ─────────────────────────────────────────────────
  {
    const session4 = "44444444-4444-4444-8444-444444444444";
    const { a } = await makeSessionPair();
    await reserveSendCounter(session4);
    await persistDrSession(key1, session4, a, {
      skippedKeysToSave: [{ id: "cascade.0", mk: new Uint8Array(32) }],
    });
    await deleteDrSession(session4);
    const gone = await loadDrSession(key1, session4);
    check("delete cascade xoá session + skipped + journal", gone === null);
    check(
      "journal rows cũng xoá theo cascade",
      (await listUnconsumedReservations(session4)).length === 0,
    );
  }

  // ── 7. serialize/deserialize zeroize + shape validation ───────────────
  {
    const { a } = await makeSessionPair();
    const bytes = await serializeDrState(a);
    const restored = await deserializeDrState(bytes);
    check(
      "serialize→deserialize cơ bản",
      restored.ns === a.ns && bytesToBase64Url(restored.rk) === bytesToBase64Url(a.rk),
    );
    await expectFail(
      "malformed record → reject",
      () => deserializeDrState(utf8ToBytes('{"v":99}')),
      "localstate-record-invalid",
    );
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("smoke crashed:", e);
  process.exit(1);
});
