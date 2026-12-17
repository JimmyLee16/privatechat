// scripts/apply-migration.mjs — apply migration files qua DATABASE_URL (manual flow, không cần psql/supabase CLI)
// Cách dùng:
//   node scripts/apply-migration.mjs supabase/migrations/00XX_a.sql [00YY_b.sql ...]
//   node scripts/apply-migration.mjs -q "select ..."   (chạy 1 query verify)
// Tracks version đã apply trong supabase_migrations.schema_migrations (convention Supabase CLI) — idempotent.
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

if (!process.env.DATABASE_URL) {
  try {
    const env = fs.readFileSync(".env.local", "utf8");
    const m = env.match(/^DATABASE_URL=(.*)$/m);
    if (m) process.env.DATABASE_URL = m[1].trim().replace(/^["']|["']$/g, "");
  } catch {}
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL thiếu (env hoặc .env.local)");
  process.exit(1);
}
const conn = { connectionString: process.env.DATABASE_URL };
if (!/sslmode=/.test(conn.connectionString)) conn.ssl = { rejectUnauthorized: false };
const c = new Client(conn);
await c.connect();

if (process.argv[2] === "-q") {
  const res = await c.query(process.argv[3]);
  console.log(JSON.stringify(res.rows, null, 2));
  await c.end();
  process.exit(0);
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error("Chưa truyền file migration");
  process.exit(1);
}

await c.query("create schema if not exists supabase_migrations");
await c.query(`create table if not exists supabase_migrations.schema_migrations (
  version text not null primary key, name text)`);
const { rows: hasStatementsRows } = await c.query(
  `select 1 from information_schema.columns
    where table_schema='supabase_migrations' and table_name='schema_migrations'
      and column_name='statements'`);
const hasStatements = hasStatementsRows.length > 0;

for (const f of files) {
  const name = path.basename(f);
  const version = name.split("_")[0];
  const { rows } = await c.query(
    "select 1 from supabase_migrations.schema_migrations where version = $1", [version]);
  if (rows.length) {
    console.log(`SKIP ${name} (version ${version} đã apply trước đó)`);
    continue;
  }
  const sql = fs.readFileSync(f, "utf8");
  try {
    await c.query("begin");
    await c.query(sql);
    if (hasStatements) {
      await c.query(
        "insert into supabase_migrations.schema_migrations (version, name, statements) values ($1,$2,$3)",
        [version, name, [sql]]);
    } else {
      await c.query(
        "insert into supabase_migrations.schema_migrations (version, name) values ($1,$2)",
        [version, name]);
    }
    await c.query("commit");
    console.log(`OK   ${name}`);
  } catch (e) {
    await c.query("rollback");
    console.error(`FAIL ${name}: ${e.message}`);
    process.exitCode = 1;
    break;
  }
}
await c.end();
