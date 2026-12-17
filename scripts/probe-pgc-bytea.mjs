// Probe: subscribe postgres_changes trên messages, insert 1 test row,
// in raw payload ra — so sánh format bytea (\x hex vs base64) rồi DELETE.
// Chạy: node scripts/probe-pgc-bytea.mjs
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

const sb = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
);
const convId = process.argv[2] ?? "ae63a594-ca56-491e-9c5b-74eb0533ec8a";
const senderId = "07ef2f30-2acd-466b-8171-68f9ce8d7fa7";

const ch = sb.channel(`probe:${Date.now()}`, { config: { private: false } });
ch.on(
  "postgres_changes",
  {
    event: "*",
    schema: "public",
    table: "messages",
    filter: `conversation_id=eq.${convId}`,
  },
  (p) => {
    console.log("PGC-EVENT:", JSON.stringify(p));
  },
);
ch.on("system", {}, (p) => console.log("SYSTEM:", JSON.stringify(p)));

ch.subscribe((status, err) => {
  console.log("STATUS:", status, err?.message ?? "");
  if (status === "SUBSCRIBED") setTimeout(doInsert, 2500);
});

async function doInsert() {
  const id = crypto.randomUUID();
  const { error } = await sb.from("messages").insert({
    id,
    conversation_id: convId,
    sender_id: senderId,
    ciphertext: "\\x" + "ab".repeat(64),
    iv: "\\x" + "cd".repeat(12),
    key_version: 7,
    message_type: "text",
  });
  console.log("INSERT:", error ? JSON.stringify(error) : `ok ${id}`);
  setTimeout(async () => {
    const del = await sb.from("messages").delete().eq("id", id);
    console.log("DELETE:", del.error ? JSON.stringify(del.error) : "ok");
    setTimeout(() => process.exit(0), 2000);
  }, 3000);
}

setTimeout(() => {
  console.log("timeout — thoát");
  process.exit(1);
}, 30000);
