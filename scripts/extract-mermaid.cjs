/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("fs");
const path = require("path");
const t = fs.readFileSync("docs/codebase-deep-dive.md", "utf8");
const re = /```mermaid\r?\n([\s\S]*?)```/g;
const names = [
  "backup-gate", "senderkey-lifecycle", "key-hierarchy", "route-gating",
  "register-login", "webauthn-enroll", "unlock-seq", "key-reset",
  "send-outbox", "attachment-e2e", "realtime-channels", "call-sequence",
  "call-state", "family-link", "contact-gate", "monitor-decrypt",
  "game-2p", "solo-game", "push-fanout", "sw-lifecycle", "rls-map",
];
let m, i = 0;
while ((m = re.exec(t))) {
  const n = names[i] || "flow-" + (i + 1);
  fs.writeFileSync(
    path.join("docs/flows", String(i + 1).padStart(2, "0") + "-" + n + ".mmd"),
    m[1],
  );
  i++;
}
console.log("extracted", i);
