// QA offline cho lib/call/use-call.ts: production fetchIceServers ném (TURN
// thiếu/không khả dụng) phải được start/accept bắt lại → toast rõ lý do +
// finalize("failed") đóng CallScreen, KHÔNG unhandled rejection / kẹt ringing.
// Dev fallback (fetchIceServers trả STUN-only, không ném) phải giữ nguyên.
//
// Chạy: node scripts/qa/w7-call-ice-fail.test.ts  (node >= 23, esbuild local)
// Bundle use-call.ts + stores/call.ts bằng esbuild, stub toàn bộ IO (supabase,
// realtime, signaling, rtc, toast, wakeLock) — không đụng mạng/DB/live.

import assert from "node:assert/strict";
import { build } from "esbuild";

interface QaGlobals {
  __qaIce: { mode: "reject"; message: string } | { mode: "stun" };
  __qaToasts: string[];
  __qaSupabase: unknown;
  __qaRtcCount: number;
  __qaNotifyFetches: number;
  __qaStates: string[];
}
const g = globalThis as unknown as QaGlobals;

interface CallStoreShape {
  state: string;
  endReason: string | null;
  signalPhase: string;
  direction: string | null;
  _patch: (p: Record<string, unknown>) => void;
}
interface EngineActions {
  start: (convId: string, media: "audio" | "video") => void;
  accept: () => void;
  hangup: () => void;
}
interface EngineModule {
  useCallStore: { getState: () => CallStoreShape };
  useCall: () => EngineActions;
}

let checks = 0;
async function check(name: string, run: () => void | Promise<void>): Promise<void> {
  await run();
  checks += 1;
  console.log(`ok ${checks} — ${name}`);
}

async function waitFor(cond: () => boolean, what: string, timeoutMs = 3_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`waitFor timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const STUBS: Record<string, string> = {
  // Store zustand thật dùng hook (useSyncExternalStore) — không gọi được ngoài
  // component trong node. Stub store thường + bắt engine qua _bindCallEngine.
  "call-store": `
    const initial = {
      state: "idle", media: "audio", direction: null, callId: null, convId: null,
      peer: null, activeSince: null, muted: false, camOn: true, speakerOn: true,
      outputSwitchable: false, localStream: null, remoteStream: null, remoteTick: 0,
      mediaError: false, endReason: null, connectionState: null, iceState: null,
      iceGatheringState: null, signalPhase: "idle", pathType: null,
    };
    const state = {
      ...initial,
      _patch: (p) => {
        if ("state" in p) (globalThis.__qaStates ||= []).push(p.state);
        Object.assign(state, p);
      },
      _reset: (endReason = null) => {
        (globalThis.__qaStates ||= []).push("idle");
        Object.assign(state, { ...initial, endReason });
      },
    };
    export const useCallStore = {
      getState: () => state,
      subscribe: () => () => {},
    };
    let engine = null;
    export function _bindCallEngine(impl) { engine = impl; }
    export function useCall() {
      return { state: state.state, media: state.media, peer: state.peer ?? undefined, ...engine };
    }
  `,
  channels: `
    export const PRIVATE_CHANNELS = true;
    export function callsigTopic(callId) { return "callsig:" + callId; }
    export function getSupabase() { return globalThis.__qaSupabase; }
    export function onResumed() { return () => {}; }
    export function registerChannel() { return () => {}; }
  `,
  unlock: `
    export const useUnlockStore = {
      getState: () => ({ isUnlocked: true }),
      subscribe: () => () => {},
    };
  `,
  signaling: `
    export class CallSignalingChannel {
      constructor(callId, onSignal) { this.callId = callId; this.onSignal = onSignal; this.sent = []; }
      async send(msg) { this.sent.push(msg); return true; }
      waitReady() { return Promise.resolve(); }
      async destroy() {}
    }
    export async function createCallSigner() {
      return { sign: async () => "qa-mac", verify: async () => true };
    }
    export async function sendIncomingPing() {}
    export function stripMac(s) { const { mac, ...rest } = s; return rest; }
    export function subscribeCallInbox() { return () => {}; }
  `,
  rtc: `
    export const CALL_ENGINE_VERSION = "qa";
    export async function fetchIceServers() {
      const b = globalThis.__qaIce;
      if (b.mode === "reject") throw new Error(b.message);
      return [{ urls: "stun:stun.qa.test:3478" }];
    }
    export class CallRTC {
      constructor(opts) {
        this.opts = opts;
        this.pc = { signalingState: "stable", localDescription: null };
        this.localStream = null;
        globalThis.__qaRtcCount = (globalThis.__qaRtcCount || 0) + 1;
      }
      async createOffer() { return { type: "offer", sdp: "v=0 qa-offer" }; }
      async acceptOffer() { return { type: "answer", sdp: "v=0 qa-answer" }; }
      async setAnswer() { return true; }
      async addIce() {}
      async initLocalMedia() { return { qaStream: true }; }
      setMuted() {}
      setCameraOn() {}
      async getQuality() { return null; }
      async describeSelectedPath() { return "host"; }
      get canRestartIce() { return false; }
      destroy() {}
    }
  `,
  "audio-route": `
    export async function applySpeakerPreference() {}
    export function attachRemoteAudio() {}
    export function detachRemoteAudio() {}
  `,
  toast: `
    export function showToast(msg) {
      const t = typeof msg === "string" ? msg : msg.title;
      (globalThis.__qaToasts ||= []).push(t);
    }
  `,
  quiet: `
    export function quietStateNow() { return { blocked: false }; }
  `,
  "device-id": `
    export function getCallDeviceId() { return "qa-dev-1"; }
  `,
};

const STUB_FILTERS: Array<[RegExp, string]> = [
  [/^@\/lib\/stores\/call$/, "call-store"],
  [/^@\/lib\/realtime\/channels$/, "channels"],
  [/^@\/lib\/stores\/unlock$/, "unlock"],
  [/^@\/lib\/push\/toast$/, "toast"],
  [/^@\/lib\/utils\/quiet$/, "quiet"],
  [/^\.\/signaling$/, "signaling"],
  [/^\.\/rtc$/, "rtc"],
  [/^\.\/audio-route$/, "audio-route"],
  [/^\.\/device-id$/, "device-id"],
];

async function bundleEngine(): Promise<string> {
  const result = await build({
    absWorkingDir: process.cwd(),
    stdin: {
      contents: `
        import "@/lib/call/use-call";
        export { useCall, useCallStore } from "@/lib/stores/call";
      `,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    // use-call import type từ store thật — không cần; stub store ở trên.
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "w7-call-ice-offline-stubs",
        setup(pluginBuild) {
          for (const [filter, name] of STUB_FILTERS) {
            pluginBuild.onResolve({ filter }, () => ({ path: name, namespace: "w7-stub" }));
          }
          pluginBuild.onLoad({ filter: /.*/, namespace: "w7-stub" }, (args) => ({
            loader: "ts",
            contents: STUBS[args.path],
          }));
        },
      },
    ],
  });
  const source = result.outputFiles?.[0]?.text;
  assert.ok(source, "no bundle output for engine entry");
  return source;
}

async function instantiate<T>(source: string): Promise<T> {
  const url = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  return (await import(url)) as T;
}

// ── Fake supabase client: ghi mọi update vào __qaUpdates ──────────────────
interface DbUpdate {
  table: string;
  patch: Record<string, unknown>;
}
const dbUpdates: DbUpdate[] = [];

const peerProfile = {
  id: "peer-1",
  username: "peer",
  display_name: "Peer QA",
  avatar_emoji: null,
  avatar_bg: null,
  avatar_url: null,
  identity_public_key: { kty: "EC" },
};

function makeBuilder(table: string, result: { data: unknown; error: unknown }) {
  const b: Record<string, unknown> = {
    select: () => b,
    eq: () => b,
    neq: () => b,
    gte: () => b,
    order: () => b,
    limit: () => b,
    insert: () => b,
    update: (patch: Record<string, unknown>) => {
      dbUpdates.push({ table, patch });
      return b;
    },
    maybeSingle: () => Promise.resolve(result),
    single: () => Promise.resolve(result),
    then: (onF?: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(onF, onR),
  };
  return b;
}

function installFakeSupabase(): void {
  const tables: Record<string, { data: unknown; error: unknown }> = {
    child_controls: { data: { calls_enabled: true }, error: null },
    conversations: { data: { type: "dm", approval_pending: false }, error: null },
    conversation_members: { data: [{ user_id: "peer-1" }], error: null },
    profiles: { data: peerProfile, error: null },
    call_logs: { data: { id: "call-qa-1" }, error: null },
  };
  g.__qaSupabase = {
    auth: {
      getUser: async () => ({ data: { user: { id: "me-1" } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from: (table: string) => makeBuilder(table, tables[table] ?? { data: null, error: null }),
    rpc: async () => ({ data: true, error: null }),
    getChannels: () => [],
    channel: () => ({ httpSend: async () => ({}) }),
    removeChannel: async () => {},
  };
}

async function main(): Promise<void> {
  const unhandled: string[] = [];
  process.on("unhandledRejection", (err) => {
    unhandled.push(String(err));
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("/api/messages/notify")) {
      g.__qaNotifyFetches = (g.__qaNotifyFetches || 0) + 1;
      return Response.json({ ok: true });
    }
    throw new Error(`unexpected fetch: ${String(input)}`);
  }) as typeof fetch;

  g.__qaToasts = [];
  g.__qaRtcCount = 0;
  g.__qaNotifyFetches = 0;
  installFakeSupabase();
  // Node không có DOM — wakeLock/visibility handler của engine đụng document.
  if (typeof (globalThis as { document?: unknown }).document === "undefined") {
    Object.defineProperty(globalThis, "document", {
      value: {
        addEventListener() {},
        removeEventListener() {},
        visibilityState: "visible",
      },
    });
  }

  const source = await bundleEngine();
  const mod = await instantiate<EngineModule>(source);
  const store = () => mod.useCallStore.getState();

  try {
    await check("production start(): ICE fetch ném → toast + finalize failed, không unhandled/kẹt ringing", async () => {
      g.__qaIce = { mode: "reject", message: "[call/ice] route returned HTTP 503" };
      g.__qaToasts = [];
      g.__qaStates = [];
      dbUpdates.length = 0;
      const rtcBefore = g.__qaRtcCount;

      mod.useCall().start("conv-1", "audio");
      await waitFor(
        () => store().state === "idle" && store().endReason !== null,
        "start finalize",
      );

      assert.ok(
        g.__qaStates.includes("ringing"),
        `phải đi qua ringing trước khi finalize, thấy: ${g.__qaStates}`,
      );
      assert.equal(store().endReason, "failed");
      assert.deepEqual(g.__qaToasts, [
        "Không lấy được cấu hình cuộc gọi từ máy chủ — thử lại nhé",
      ]);
      assert.ok(
        dbUpdates.some(
          (u) => u.table === "call_logs" && (u.patch as { status?: string }).status === "failed",
        ),
        `call_logs phải được update status=failed, có: ${JSON.stringify(dbUpdates)}`,
      );
      assert.equal(g.__qaRtcCount, rtcBefore, "rtc không được tạo khi ICE fetch ném");
      await new Promise((r) => setTimeout(r, 50));
      assert.deepEqual(unhandled, [], `unhandled rejection: ${unhandled}`);
    });

    await check("production accept(): ICE fetch ném → toast + finalize failed, callee không ghi DB", async () => {
      g.__qaIce = { mode: "reject", message: "[call/ice] production response has no TURN server" };
      g.__qaToasts = [];
      g.__qaStates = [];
      dbUpdates.length = 0;
      const rtcBefore = g.__qaRtcCount;

      store()._patch({
        state: "ringing",
        direction: "incoming",
        callId: "call-qa-2",
        convId: "conv-1",
        peer: peerProfile,
        media: "audio",
        camOn: false,
        muted: false,
      });
      g.__qaStates = [];
      mod.useCall().accept();
      await waitFor(
        () => store().state === "idle" && store().endReason !== null,
        "accept finalize",
      );

      assert.ok(
        g.__qaStates.includes("connecting"),
        `phải đi qua connecting, thấy: ${g.__qaStates}`,
      );
      assert.equal(store().endReason, "failed");
      assert.deepEqual(g.__qaToasts, [
        "Không lấy được cấu hình cuộc gọi từ máy chủ — thử lại nhé",
      ]);
      assert.equal(
        dbUpdates.filter((u) => u.table === "call_logs").length,
        0,
        "callee không được update call_logs (RLS caller-only)",
      );
      assert.equal(g.__qaRtcCount, rtcBefore);
      await new Promise((r) => setTimeout(r, 50));
      assert.deepEqual(unhandled, [], `unhandled rejection: ${unhandled}`);
    });

    await check("dev fallback: ICE fetch trả STUN-only → call vẫn mở (ringing), không toast lỗi, không finalize", async () => {
      g.__qaIce = { mode: "stun" };
      g.__qaToasts = [];
      dbUpdates.length = 0;
      const rtcBefore = g.__qaRtcCount;
      const notifyBefore = g.__qaNotifyFetches;

      mod.useCall().start("conv-1", "video");
      await waitFor(
        () => store().state === "ringing" && store().signalPhase === "offer-sent",
        "offer-sent",
      );

      assert.equal(g.__qaRtcCount, rtcBefore + 1, "rtc phải được tạo với STUN-only");
      assert.equal(store().endReason, null);
      assert.equal(store().direction, "outgoing");
      assert.deepEqual(g.__qaToasts, []);
      assert.equal(g.__qaNotifyFetches, notifyBefore + 1, "push ping notify vẫn được bắn");

      mod.useCall().hangup();
      await waitFor(
        () => store().state === "idle" && store().endReason !== null,
        "hangup finalize",
      );
      assert.equal(store().endReason, "hangup");
      await new Promise((r) => setTimeout(r, 50));
      assert.deepEqual(unhandled, [], `unhandled rejection: ${unhandled}`);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log(`\nw7-call-ice-fail: ${checks} checks passed`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
