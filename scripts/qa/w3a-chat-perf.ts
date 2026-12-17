import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CoalescedSingleFlight,
  GenerationGate,
  SessionSearchCache,
  compareMessageCursor,
  isMessageAfterCursor,
  mapWithConcurrency,
  messageCursorFilter,
  newestMessageMarker,
  normalizeSearchText,
} from "../../lib/stores/chat";
import {
  PostgresChangeDeduper,
  postgresChangeFingerprint,
  type PostgresChange,
} from "../../lib/realtime/channels";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let checks = 0;
async function check(name: string, run: () => void | Promise<void>): Promise<void> {
  await run();
  checks += 1;
  console.log(`ok ${checks} — ${name}`);
}

function messageChange(
  eventType: PostgresChange["eventType"],
  extra: Record<string, unknown> = {},
): PostgresChange {
  return {
    eventType,
    new:
      eventType === "DELETE"
        ? {}
        : {
            id: "m-2",
            created_at: "2026-11-22T10:00:00.000Z",
            edited_at: null,
            deleted_at: null,
            expires_at: null,
            ...extra,
          },
    old: eventType === "DELETE" ? { id: "m-2", ...extra } : {},
  };
}

const measurements: Record<string, unknown> = {};

async function main(): Promise<void> {
  await check("one useMessages lifecycle and messages-prop boundary (static counter)", () => {
    const page = readFileSync(
      join(process.cwd(), "app/(app)/chat/[id]/page.tsx"),
      "utf8",
    );
    const list = readFileSync(
      join(process.cwd(), "components/chat/MessageList.tsx"),
      "utf8",
    );
    const lifecycleCount =
      page.split("useMessages(id)").length - 1 +
      list.split("useMessages(conv.id)").length - 1;
    assert.equal(lifecycleCount, 1);
    assert.equal(list.includes("messages: Msg[]"), true);
    assert.equal(page.includes("messages={messages}"), true);
    assert.equal(list.includes("data-virtualized=\"true\""), true);
    assert.equal(list.includes("VIRTUAL_THRESHOLD = 300"), true);
    measurements.lifecycle_useMessages = { baseline: 2, current: lifecycleCount };
    measurements.virtualization_threshold_rows = 300;
  });

  await check("one static focus listener + idempotent global teardown hooks", () => {
    const conversations = readFileSync(
      join(process.cwd(), "lib/hooks/use-conversations.ts"),
      "utf8",
    );
    const store = readFileSync(join(process.cwd(), "lib/stores/chat.ts"), "utf8");
    const channels = readFileSync(
      join(process.cwd(), "lib/realtime/channels.ts"),
      "utf8",
    );
    const focusCount =
      conversations.split("window.addEventListener(\"focus\"").length -
        1 +
      store.split("window.addEventListener(\"focus\"").length - 1;
    assert.equal(focusCount, 1);
    assert.equal(channels.includes("unbindLifecycle();"), true);
    for (const disposer of [
      "stopFocusListener?.()",
      "stopUserSubscription?.()",
      "stopContactRequests?.()",
      "stopUnlockSubscription?.()",
      "stopAuthSubscription?.()",
    ]) {
      assert.equal(store.includes(disposer), true, disposer);
    }
    measurements.focus_listeners_static = { baseline: "per-hook", current: focusCount };
  });

  const deduper = new PostgresChangeDeduper();
  let sideEffects = 0;
  const deliver = (accepted: boolean) => {
    if (accepted) sideEffects += 1;
  };

  await check("PGC duplicate is rejected before consumer side effects", () => {
    const change = messageChange("INSERT");
    deliver(
      deduper.accept("c-1", "pgc:c-1", "messages", change, false, false, 1_000),
    );
    deliver(
      deduper.accept("c-1", "conv:c-1", "messages", change, false, false, 1_001),
    );
    assert.equal(sideEffects, 1);
    assert.equal(deduper.size, 1);
    measurements.pgc_duplicate_side_effects = { baseline: 2, current: sideEffects };
  });

  await check("private topic is primary; public topic is fallback only", () => {
    deduper.clear();
    const first = messageChange("INSERT");
    assert.equal(
      deduper.accept("c-1", "conv:c-1", "messages", first, true, true, 2_000),
      true,
    );
    assert.equal(
      deduper.accept("c-1", "pgc:c-1", "messages", first, true, true, 2_001),
      false,
    );
    const next = messageChange("INSERT", { id: "m-3" });
    assert.equal(
      deduper.accept("c-1", "conv:c-1", "messages", next, false, true, 2_002),
      false,
    );
    assert.equal(
      deduper.accept("c-1", "pgc:c-1", "messages", next, false, true, 2_003),
      true,
    );
  });

  await check("event tuple distinguishes real edit/delete, not duplicate delivery", () => {
    const insert = messageChange("INSERT");
    const edited = messageChange("UPDATE", { edited_at: "2026-11-22T10:01:00.000Z" });
    const deleted = messageChange("UPDATE", { deleted_at: "2026-11-22T10:02:00.000Z" });
    assert.notEqual(
      postgresChangeFingerprint("messages", insert),
      postgresChangeFingerprint("messages", edited),
    );
    assert.notEqual(
      postgresChangeFingerprint("messages", edited),
      postgresChangeFingerprint("messages", deleted),
    );
    assert.equal(deduper.accept("c-2", "conv:c-2", "messages", edited, true, false), true);
    assert.equal(deduper.accept("c-2", "pgc:c-2", "messages", edited, true, false), false);
    assert.equal(deduper.accept("c-2", "conv:c-2", "messages", deleted, true, false), true);
  });

  let refreshRuns = 0;
  let refreshActive = 0;
  let refreshMaxActive = 0;
  const refresh = new CoalescedSingleFlight(async () => {
    refreshRuns += 1;
    refreshActive += 1;
    refreshMaxActive = Math.max(refreshMaxActive, refreshActive);
    await sleep(35);
    refreshActive -= 1;
  }, 15);

  await check("10-event burst coalesces to one refresh", async () => {
    await Promise.all(Array.from({ length: 10 }, () => refresh.request()));
    assert.equal(refreshRuns, 1);
    assert.equal(refreshMaxActive, 1);
    measurements.refresh_runs_for_10_event_burst = {
      baseline: 10,
      current: refreshRuns,
    };
  });

  await check("requests during flight get one trailing run, never overlap", async () => {
    const first = refresh.request();
    await sleep(22); // delay 15ms → first task đang chạy
    const trailing = Array.from({ length: 10 }, () => refresh.request());
    await Promise.all([first, ...trailing]);
    assert.equal(refreshRuns, 3); // burst test=1; lần này current+trailing=2
    assert.equal(refreshMaxActive, 1);
  });

  await check("scheduler cancel is idempotent and suppresses queued request", async () => {
    const pending = refresh.request();
    refresh.cancel();
    refresh.cancel();
    await pending;
    await sleep(25);
    assert.equal(refreshRuns, 3);
  });

  await check("markRead marker follows actual newest (created_at,id), not call time", () => {
    const base = [
      { id: "m-1", created_at: "2026-11-22T10:00:00.000Z", expires_at: null },
      { id: "m-2", created_at: "2026-11-22T10:00:00.000Z", expires_at: null },
    ];
    const first = newestMessageMarker(base);
    assert.equal(first, newestMessageMarker([...base].reverse()));
    assert.notEqual(
      first,
      newestMessageMarker([
        ...base,
        { id: "m-3", created_at: "2026-11-22T10:00:00.000Z", expires_at: null },
      ]),
    );
  });

  await check("Vietnamese normalized search text is stable", () => {
    assert.equal(normalizeSearchText("  Xin chào, ĐÔNG  "), "xin chao, dong");
  });

  await check("session plaintext cache is account-scoped and edit-invalidated", () => {
    const cache = new SessionSearchCache(2);
    cache.setScope("account-a", 1);
    cache.set("c-1", "m-1", "edit-1", "Xin chào");
    assert.equal(cache.get("c-1", "m-1", "edit-1")?.normalized, "xin chao");
    assert.equal(cache.get("c-1", "m-1", "edit-2"), undefined);
    cache.setScope("account-a", 2);
    assert.equal(cache.get("c-1", "m-1", "edit-1"), undefined);
    cache.set("c-1", "m-1", "edit-1", "account A2");
    cache.setScope("account-b", 1);
    assert.equal(cache.get("c-1", "m-1", "edit-1"), undefined);
    cache.set("c-1", "m-2", "edit-1", "B2");
    cache.set("c-1", "m-3", "edit-1", "B3");
    assert.equal(cache.size, 2); // bounded LRU
  });

  await check("search generation rejects stale completion", () => {
    const gate = new GenerationGate();
    const old = gate.next();
    const current = gate.next();
    assert.equal(gate.isCurrent(old), false);
    assert.equal(gate.isCurrent(current), true);
    gate.invalidate();
    assert.equal(gate.isCurrent(current), false);
  });

  let searchActive = 0;
  let searchMaxActive = 0;
  await check("search workers are bounded and keep deterministic result order", async () => {
    const result = await mapWithConcurrency(
      Array.from({ length: 18 }, (_, index) => index),
      3,
      async (index) => {
        searchActive += 1;
        searchMaxActive = Math.max(searchMaxActive, searchActive);
        await sleep(8 - (index % 3));
        searchActive -= 1;
        return index * 2;
      },
    );
    assert.deepEqual(result, Array.from({ length: 18 }, (_, index) => index * 2));
    assert.equal(searchMaxActive, 3);
    measurements.search_worker_bound = { baseline: 1, testedLimit: 3, observedMax: searchMaxActive };
  });

  await check("poll cursor excludes (created_at,id), including equal timestamp", () => {
    const cursor = { created_at: "2026-11-22T10:00:00.000Z", id: "m-2" };
    assert.equal(compareMessageCursor(cursor, cursor), 0);
    assert.equal(isMessageAfterCursor(cursor, cursor), false);
    assert.equal(
      isMessageAfterCursor({ ...cursor, id: "m-1" }, cursor),
      false,
    );
    assert.equal(
      isMessageAfterCursor({ ...cursor, id: "m-3" }, cursor),
      true,
    );
    assert.equal(
      isMessageAfterCursor(
        { created_at: "2026-11-22T10:00:01.000Z", id: "m-0" },
        cursor,
      ),
      true,
    );
    const filter = messageCursorFilter(cursor);
    assert.equal(filter.includes("created_at.gt."), true);
    assert.equal(filter.includes("created_at.gte."), false);
    assert.equal(filter.includes("id.gt.m-2"), true);
    measurements.poll_equal_cursor_reprocessed = {
      baseline: true,
      current: isMessageAfterCursor(cursor, cursor),
    };
  });

  console.log(`W3-PERF-A chat perf: ${checks} checks passed`);
  console.log(`W3A_MEASUREMENTS ${JSON.stringify(measurements)}`);
  console.log("W3A_NOTE static + deterministic request-count simulation; no browser/network profile or build run");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
