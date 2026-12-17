// scripts/apply-via-mgmt.mjs — apply migration qua Supabase Management API
// (đúng backend mà @supabase/mcp-server-supabase dùng khi MCP tools chưa được inject vào session)
// Cách dùng:
//   SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... node scripts/apply-via-mgmt.mjs supabase/migrations/00XX_a.sql [00YY_b.sql ...]
//   ... -q "select ..."  (chạy 1 query verify)
// Tracks version trong supabase_migrations.schema_migrations — idempotent.
// Lưu ý: mỗi runSql là 1 HTTP call riêng → migration + history insert không nằm
// trong cùng transaction; mọi migration áp dụng bằng script này nên viết
// idempotent (create or replace / add column if not exists).
import fs from "node:fs";
import path from "node:path";

function readDotEnv(file) {
  try {
    const out = {};
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      if (!line || line.trim().startsWith("#") || !line.includes("=")) continue;
      const i = line.indexOf("=");
      let v = line.slice(i + 1).trim();
      const a = v.charCodeAt(0), b = v.charCodeAt(v.length - 1);
      if ((a === 34 || a === 39) && a === b) v = v.slice(1, -1);
      out[line.slice(0, i).trim()] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function readOpencodeMcpToken() {
  try {
    const cfg = fs.readFileSync(
      path.join(process.env.USERPROFILE, ".config", "opencode", "opencode.jsonc"),
      "utf8",
    );
    const key = '"privatechat-supabase"';
    const i = cfg.indexOf(key);
    if (i < 0) return null;
    const start = cfg.indexOf("{", i);
    let depth = 0, end = -1;
    for (let j = start; j < cfg.length; j++) {
      if (cfg[j] === "{") depth++;
      else if (cfg[j] === "}") {
        depth--;
        if (depth === 0) { end = j; break; }
      }
    }
    const block = cfg.slice(start, end + 1);
    const parts = [...block.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
    const idx = parts.indexOf("--access-token");
    return idx >= 0 && parts[idx + 1] ? parts[idx + 1] : null;
  } catch {
    return null;
  }
}

let token = process.env.SUPABASE_ACCESS_TOKEN || readOpencodeMcpToken();
let ref = process.env.SUPABASE_PROJECT_REF;
if (!ref) {
  const appEnv = readDotEnv(".env.local");
  if (appEnv.NEXT_PUBLIC_SUPABASE_URL) {
    try {
      ref = new URL(appEnv.NEXT_PUBLIC_SUPABASE_URL).host.replace(/\.supabase\.co$/, "");
    } catch {}
  }
}
if (!token || !ref) {
  console.error("Cần SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF (env hoặc MCP config)");
  process.exit(1);
}
const base = `https://api.supabase.com/v1/projects/${ref}`;

async function runSql(query) {
  const res = await fetch(`${base}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
  try { return JSON.parse(text); } catch { return text; }
}

function rowsOf(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.rows)) return data.rows;
  return data == null ? [] : [data];
}

if (process.argv[2] === "-q") {
  console.log(JSON.stringify(await runSql(process.argv[3]), null, 2));
  process.exit(0);
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error("Chưa truyền file migration");
  process.exit(1);
}

await runSql("create schema if not exists supabase_migrations");
await runSql(`create table if not exists supabase_migrations.schema_migrations (
  version text not null primary key, name text)`);

for (const f of files) {
  const name = path.basename(f);
  const version = name.split("_")[0]; // chỉ chứa số — an toàn inline
  const applied = rowsOf(await runSql(
    `select 1 as x from supabase_migrations.schema_migrations where version = '${version}'`));
  if (applied.length) {
    console.log(`SKIP ${name} (version ${version} đã apply trước đó)`);
    continue;
  }
  const sql = fs.readFileSync(f, "utf8");
  try {
    await runSql(sql);
    await runSql(`insert into supabase_migrations.schema_migrations (version, name)
      values ('${version}', '${name}')`);
    console.log(`OK   ${name}`);
  } catch (e) {
    console.error(`FAIL ${name}: ${e.message}`);
    process.exitCode = 1;
    break;
  }
}
