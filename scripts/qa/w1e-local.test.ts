import assert from "node:assert/strict";
import {
  canDrainOutboxItem,
  db,
  filterLiveMessages,
  isMessageExpired,
  ownedMetaKey,
  type CachedMessage,
} from "../../lib/db/index";

const NOW = Date.parse("2026-11-20T12:00:00.000Z");
const BASE = {
  conv_id: "conv-1",
  ciphertext: "Y2lwaGVydGV4dA",
  iv: "aXYtMTIzNDU2Nzg",
  key_version: 1,
  message_type: "text",
  created_at: "2026-11-20T11:00:00.000Z",
  edited_at: null,
  deleted_at: null,
} as const;

function msg(
  id: string,
  owner_uid: string,
  expires_at: string | null,
  sender_id = "peer-1",
): CachedMessage {
  return { id, owner_uid, sender_id, expires_at, ...BASE };
}

let checks = 0;
function check(name: string, fn: () => void): void {
  fn();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

check("null expiry stays live", () => {
  assert.equal(isMessageExpired(null, NOW), false);
});

check("future expiry stays live", () => {
  assert.equal(isMessageExpired("2026-11-20T12:00:01.000Z", NOW), false);
});

check("past expiry is rejected", () => {
  assert.equal(isMessageExpired("2026-11-20T11:59:59.000Z", NOW), true);
});

check("exact deadline is expired", () => {
  assert.equal(isMessageExpired("2026-11-20T12:00:00.000Z", NOW), true);
});

check("invalid non-null expiry fails closed", () => {
  assert.equal(isMessageExpired("not-a-date", NOW), true);
});

check("cache filter keeps only live rows owned by current account", () => {
  const rows = [
    msg("a-live", "account-a", null),
    msg("a-future", "account-a", "2026-11-20T12:00:01.000Z"),
    msg("a-expired", "account-a", "2026-11-20T11:59:59.000Z"),
    msg("b-live", "account-b", null),
    msg("legacy", "", null),
  ];
  assert.deepEqual(
    filterLiveMessages(rows, "account-a", NOW).map((row) => row.id),
    ["a-live", "a-future"],
  );
});

check("unscoped legacy read cannot expose account-owned rows", () => {
  const rows = [msg("a", "account-a", null), msg("legacy", "", null)];
  assert.deepEqual(filterLiveMessages(rows, undefined, NOW).map((r) => r.id), [
    "legacy",
  ]);
});

check("outbox drains a live item for its bound owner", () => {
  assert.equal(
    canDrainOutboxItem(
      { owner_uid: "account-a", sender_id: "account-a", next_attempt_at: 0 },
      "account-a",
      NOW,
    ),
    true,
  );
});

check("outbox never drains account A under account B", () => {
  assert.equal(
    canDrainOutboxItem(
      { owner_uid: "account-a", sender_id: "account-a", next_attempt_at: 0 },
      "account-b",
      NOW,
    ),
    false,
  );
});

check("outbox rejects sender/owner mismatch", () => {
  assert.equal(
    canDrainOutboxItem(
      { owner_uid: "account-a", sender_id: "account-b", next_attempt_at: 0 },
      "account-a",
      NOW,
    ),
    false,
  );
});

check("outbox rejects empty owner", () => {
  assert.equal(
    canDrainOutboxItem(
      { owner_uid: "", sender_id: "", next_attempt_at: 0 },
      "",
      NOW,
    ),
    false,
  );
});

check("outbox respects retry backoff", () => {
  assert.equal(
    canDrainOutboxItem(
      { owner_uid: "account-a", sender_id: "account-a", next_attempt_at: NOW + 1 },
      "account-a",
      NOW,
    ),
    false,
  );
});

check("owned meta keys isolate identical keys across accounts", () => {
  assert.notEqual(
    ownedMetaKey("account-a", "last_seen:conv-1"),
    ownedMetaKey("account-b", "last_seen:conv-1"),
  );
});

check("owned meta keys are deterministic", () => {
  assert.equal(
    ownedMetaKey("account-a", "last_read:conv-1"),
    "9:account-alast_read:conv-1",
  );
});

check("Dexie schema is migrated to version 4 with peer key pins", () => {
  assert.equal(db.verno, 4);
});

console.log(`W1-E pure/local helpers: ${checks} checks passed`);
