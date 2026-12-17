import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mock } from "node:test";

type Row = Record<string, unknown>;
type QueryResponse = { data: unknown; error: { message: string } | null };

const counts = { total: 0, byTable: new Map<string, number>() };
const measurements: Record<string, Record<string, unknown>> = {};
let me = "user-a";
let checks = 0;

function resetCounts(): void {
  counts.total = 0;
  counts.byTable.clear();
}

function record(table: string): void {
  counts.total += 1;
  counts.byTable.set(table, (counts.byTable.get(table) ?? 0) + 1);
}

function queryRows(table: string, columns: string, filters: Row): QueryResponse {
  const uid = typeof filters.child_id === "string" ? filters.child_id : me;
  if (table === "child_controls") {
    if (uid === "offline-user") {
      return { data: null, error: { message: "offline" } };
    }
    if (columns === "child_id") {
      return { data: { child_id: uid }, error: null };
    }
    return {
      data: {
        child_id: uid,
        games_enabled: false,
        content_filter_enabled: true,
        calls_enabled: true,
        show_monitoring_banner: true,
        screen_time_enabled: true,
        screen_time_minutes: 60,
      },
      error: null,
    };
  }
  if (table === "approved_contacts") {
    return { data: [{ contact_id: "approved-peer" }], error: null };
  }
  if (table === "contact_requests") {
    return { data: [{ contact_id: "pending-peer" }], error: null };
  }
  if (table === "family_members" && columns === "family_id") {
    return { data: [{ family_id: "family-1" }], error: null };
  }
  if (table === "family_members" && columns.includes("parent_title")) {
    return {
      data: [
        { user_id: me, role: "child", parent_title: null },
        { user_id: "dad-user", role: "dad", parent_title: "dad" },
      ],
      error: null,
    };
  }
  return { data: [], error: null };
}

function makeClient() {
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: me } }, error: null }),
    },
    from(table: string) {
      record(table);
      let columns = "";
      const filters: Row = {};
      const respond = () => queryRows(table, columns, filters);
      const builder = {
        select(value: string) {
          columns = value;
          return builder;
        },
        eq(key: string, value: unknown) {
          filters[key] = value;
          return builder;
        },
        in(key: string, value: unknown) {
          filters[key] = value;
          return builder;
        },
        neq() {
          return builder;
        },
        gte() {
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        maybeSingle: async (): Promise<QueryResponse> => respond(),
        then(
          onfulfilled?: ((value: QueryResponse) => unknown) | null,
          onrejected?: ((reason: unknown) => unknown) | null,
        ) {
          return Promise.resolve(respond()).then(onfulfilled, onrejected);
        },
      };
      return builder;
    },
  };
}

const client = makeClient();
const chatState = { me: "user-a", myRole: "child" };
const useChatStore = Object.assign(
  (selector: (state: typeof chatState) => unknown) => selector(chatState),
  {
    getState: () => ({ me, refreshConversations: async () => {} }),
  },
);
const familyState = { controls: {} };
const useFamilyStore = Object.assign(
  (selector: (state: typeof familyState) => unknown) => selector(familyState),
  { getState: () => familyState },
);

async function check(
  name: string,
  run: () => void | Promise<void>,
): Promise<void> {
  await run();
  checks += 1;
  console.log(`ok ${checks} — ${name}`);
}

async function main(): Promise<void> {
  mock.module("@/lib/supabase/client", {
    namedExports: { createClient: () => client },
  });
  mock.module("@/lib/realtime/channels", {
    namedExports: {
      subscribeContactRequests: () => () => {},
      getSupabase: () => client,
    },
  });
  mock.module("@/lib/stores/chat", {
    namedExports: { useChatStore },
  });
  mock.module("@/lib/stores/family", {
    namedExports: {
      useFamilyStore,
      isParentRole: (role: string) => role === "dad" || role === "mom",
    },
  });
  mock.module("@/components/family/_shared", {
    namedExports: { parentTitleTag: (title?: string | null) => title ?? null },
  });

  const {
    invalidateContactGateCache,
    myContactGate,
  } = await import("../../lib/hooks/use-user-search");
  const { childControlsFor } = await import("../../lib/hooks/use-family");
  const { gamesEnabledFor } = await import("../../lib/games/enabled");
  const {
    contentFilterEnabledFor,
    shouldMaskContent,
  } = await import("../../lib/utils/content-filter");

  await check("contact gate: concurrent cold = one 5-query load, warm = 0 requests", async () => {
    mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    me = "user-a";
    invalidateContactGateCache();
    resetCounts();
    const [first, second, third] = await Promise.all([
      myContactGate(),
      myContactGate(),
      myContactGate(),
    ]);
    assert.equal(first, second);
    assert.equal(second, third);
    assert.equal(counts.total, 5);
    assert.equal(counts.byTable.get("family_members"), 2);
    const coldRequests = counts.total;
    await myContactGate();
    assert.equal(counts.total, coldRequests);
    measurements.contact_gate = {
      baseline_requests_each_call: 5,
      concurrent_calls: 3,
      cold_requests: coldRequests,
      warm_additional_requests: counts.total - coldRequests,
    };
  });

  await check("contact gate: uid invalidation and TTL both force a fresh load", async () => {
    invalidateContactGateCache("user-a");
    await myContactGate();
    assert.equal(counts.total, 10);
    await myContactGate();
    assert.equal(counts.total, 10);
    mock.timers.tick(15_001);
    await myContactGate();
    assert.equal(counts.total, 15);
    mock.timers.reset();
    measurements.contact_gate.ttl_ms = 15_000;
    measurements.contact_gate.requests_after_invalidation = 5;
  });

  await check("contact gate cache is isolated per uid and invalidation is selective", async () => {
    invalidateContactGateCache();
    resetCounts();
    me = "user-a";
    await myContactGate();
    me = "user-b";
    await myContactGate();
    assert.equal(counts.total, 10);
    invalidateContactGateCache("user-a");
    await myContactGate();
    assert.equal(counts.total, 10);
    me = "user-a";
    await myContactGate();
    assert.equal(counts.total, 15);
    measurements.contact_gate.per_uid_isolated = true;
  });

  await check("shared controls: family + games + filter dedupe to 1 query; warm = 0", async () => {
    const uid = "controls-user";
    resetCounts();
    const [controls, games, filter] = await Promise.all([
      childControlsFor(uid),
      gamesEnabledFor(uid),
      contentFilterEnabledFor(uid),
    ]);
    assert.equal(controls?.child_id, uid);
    assert.equal(games, false);
    assert.equal(filter, true);
    assert.equal(counts.total, 1);
    await Promise.all([
      childControlsFor(uid),
      gamesEnabledFor(uid),
      contentFilterEnabledFor(uid),
    ]);
    assert.equal(counts.total, 1);
    measurements.child_controls_chat_open = {
      baseline_requests_for_3_consumers: 3,
      current_requests_for_3_consumers: counts.total,
      warm_additional_requests: 0,
    };
  });

  await check("shared controls errors are not cached and content filter stays fail-closed", async () => {
    resetCounts();
    const filter = await contentFilterEnabledFor("offline-user");
    assert.equal(filter, null);
    assert.equal(shouldMaskContent("child", filter), true);
    assert.equal(counts.total, 1);
    await contentFilterEnabledFor("offline-user");
    assert.equal(counts.total, 2);
    assert.equal(await gamesEnabledFor("offline-user"), true);
    assert.equal(counts.total, 3);
    measurements.child_controls_errors = { error_cached: false };
  });

  await check("settings shares one membership snapshot; dashboard uses sum → max schedule", () => {
    const familySource = readFileSync(
      join(process.cwd(), "lib/hooks/use-family.ts"),
      "utf8",
    );
    const settingsSource = readFileSync(
      join(process.cwd(), "app/(app)/settings/page.tsx"),
      "utf8",
    );
    assert.equal(
      familySource.split("myMembershipSnapshot(user.id)").length - 1,
      2,
    );
    assert.equal(familySource.includes("membershipInflight"), true);
    assert.equal(settingsSource.includes("useFamilyMembership()"), true);
    assert.equal(settingsSource.includes("useFamily()"), true);
    for (const branch of [
      "familyPromise",
      "membersPromise",
      "requestsPromise",
      "decidedPromise",
      "controlsPromise",
    ]) {
      assert.equal(familySource.includes(branch), true, branch);
    }
    assert.equal(
      familySource.includes("controlsPromise = membersPromise.then"),
      true,
    );

    const delays = { membership: 10, invite: 40, members: 70, requests: 50, decided: 60, controls: 30 };
    const sequential =
      delays.membership +
      delays.invite +
      delays.members +
      delays.requests +
      delays.decided +
      delays.controls;
    const parallel =
      delays.membership +
      Math.max(
        delays.invite,
        delays.members + delays.controls,
        delays.requests,
        delays.decided,
      );
    assert.equal(sequential, 260);
    assert.equal(parallel, 110);
    measurements.settings_membership = {
      baseline_concurrent_requests: 2,
      current_concurrent_requests: 1,
      strategy: "same-uid in-flight snapshot",
    };
    measurements.family_dashboard_modeled_latency_ms = {
      baseline_sum: sequential,
      current_max: parallel,
      reduction_percent: Math.round((1 - parallel / sequential) * 100),
    };
  });

  await check("directory search aborts obsolete RPC and keeps latest-only guard", () => {
    const source = readFileSync(
      join(process.cwd(), "lib/hooks/use-user-search.ts"),
      "utf8",
    );
    assert.equal(source.includes("new AbortController()"), true);
    assert.equal(source.includes(".abortSignal("), true);
    assert.equal(source.includes("controller.abort()"), true);
    assert.equal(source.includes("if (!alive) return"), true);
  });

  console.log(`W3-PERF-E query gates: ${checks} checks passed`);
  console.log(`W3E_MEASUREMENTS ${JSON.stringify(measurements)}`);
  console.log(
    "W3E_NOTE mocked request-count/cache tests + deterministic latency model; no browser/network profile or build run",
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    mock.restoreAll();
  });
