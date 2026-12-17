import assert from "node:assert/strict";
import {
  maskMessageForDisplay,
  maskText,
  resolveContentFilterState,
  shouldMaskContent,
  type ContentFilterMessage,
} from "../../lib/utils/content-filter";

interface TestMessage extends ContentFilterMessage {
  id: string;
  attachment?: { kind: "image" | "file" | "audio"; name?: string };
}

function msg(
  plaintext: string | null,
  extra: Partial<TestMessage> = {},
): TestMessage {
  return { id: "m1", plaintext, message_type: "text", ...extra };
}

let checks = 0;
function check(name: string, run: () => void): void {
  run();
  checks += 1;
  console.log(`ok ${checks} — ${name}`);
}

check("bubble/search-result text is masked without mutating memory plaintext", () => {
  const original = msg("hello fuck");
  const shown = maskMessageForDisplay(original, true);
  assert.equal(shown.plaintext, "hello ••••");
  assert.equal(original.plaintext, "hello fuck");
  assert.notEqual(shown, original);
});

check("attachment caption is masked but descriptor is preserved", () => {
  const original = msg("caption fuck", {
    message_type: "file",
    attachment: { kind: "file", name: "document.pdf" },
  });
  const shown = maskMessageForDisplay(original, true);
  assert.equal(shown.plaintext, "caption ••••");
  assert.equal(shown.attachment, original.attachment);
  assert.equal(shown.attachment?.name, "document.pdf");
});

check("reply quote uses the same render selector", () => {
  const reply = msg("reply shit");
  assert.equal(maskMessageForDisplay(reply, true).plaintext, "reply ••••");
  assert.equal(reply.plaintext, "reply shit");
});

check("action-sheet preview is masked while original action payload stays raw", () => {
  const action = msg("action bitch");
  const preview = maskMessageForDisplay(action, true);
  assert.equal(preview.plaintext, "action •••••");
  assert.equal(action.plaintext, "action bitch");
});

check("pin and conversation-preview surfaces can share the same selector", () => {
  const pinned = msg("pin fuck");
  const preview = maskMessageForDisplay(pinned, true);
  assert.equal(preview.plaintext, "pin ••••");
  assert.equal(preview.id, pinned.id);
});

check("game result no_contest and game payload are untouched", () => {
  const game = {
    event: "result",
    result: "no_contest",
  };
  const original = msg("fuck no_contest", {
    message_type: "game",
    game,
  });
  const shown = maskMessageForDisplay(original, true);
  assert.equal(shown, original);
  assert.equal(shown.plaintext, "fuck no_contest");
  assert.equal(shown.game, game);
});

check("locked, system, call and sticker payloads are not rewritten", () => {
  for (const original of [
    msg(null),
    msg("fuck", { message_type: "system" }),
    msg("fuck", { message_type: "call" }),
    msg("fuck", { sticker: { pack: "p", id: "s" } }),
  ]) {
    assert.equal(maskMessageForDisplay(original, true), original);
  }
});

check("child + loading/unknown setting fails closed", () => {
  assert.equal(shouldMaskContent("child", null), true);
  assert.equal(shouldMaskContent("child", undefined), true);
});

check("offline/query error without cache fails closed for child", () => {
  const state = resolveContentFilterState(undefined, { status: "error" });
  assert.equal(state, null);
  assert.equal(shouldMaskContent("child", state), true);
  assert.equal(maskMessageForDisplay(msg("fuck"), shouldMaskContent("child", state)).plaintext, "••••");
});

check("offline/query error reuses last-known enabled setting", () => {
  const state = resolveContentFilterState(true, { status: "error" });
  assert.equal(state, true);
  assert.equal(shouldMaskContent("child", state), true);
});

check("offline/query error reuses last-known disabled setting", () => {
  const state = resolveContentFilterState(false, { status: "error" });
  assert.equal(state, false);
  assert.equal(shouldMaskContent("child", state), false);
});

check("successful query replaces last-known state", () => {
  assert.equal(
    resolveContentFilterState(true, { status: "success", enabled: false }),
    false,
  );
  assert.equal(
    resolveContentFilterState(false, { status: "success", enabled: true }),
    true,
  );
});

check("adult/non-child roles never mask, even with unknown or enabled state", () => {
  for (const role of ["dad", "mom", "family_member"]) {
    for (const state of [true, false, null, undefined]) {
      assert.equal(shouldMaskContent(role, state), false);
    }
  }
});

check("unknown role never masks a non-child account", () => {
  for (const role of [null, undefined, "unknown"]) {
    for (const state of [true, false, null, undefined]) {
      assert.equal(shouldMaskContent(role, state), false);
    }
  }
});

check("child with known disabled setting stays unmasked", () => {
  const original = msg("fuck");
  const shown = maskMessageForDisplay(original, shouldMaskContent("child", false));
  assert.equal(shown, original);
});

check("URL/email protection remains intact under the shared selector", () => {
  assert.equal(
    maskText("fuck https://example.test/fuck test@fuck.com"),
    "•••• https://example.test/fuck test@fuck.com",
  );
});

console.log(`W2-K content filter: ${checks} checks passed`);
