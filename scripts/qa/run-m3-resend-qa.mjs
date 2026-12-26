#!/usr/bin/env node
// PGlite harness cho scripts/qa/m3-resend.sql.
//
// Apply toàn bộ supabase/migrations theo thứ tự tên file (bao gồm 0066 sau
// 0065), rồi chạy QA trong một Postgres WASM in-memory. Harness stub các phần
// Supabase runtime không tồn tại trong PGlite thuần: auth.users/auth.uid,
// storage, realtime, roles anon/authenticated/service_role và pg_cron schema.
// Vault không cần stub: 0045 đã degrade an toàn khi supabase_vault absent.
//
// Chạy: node scripts/qa/run-m3-resend-qa.mjs

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const PGLITE_VERSION = "0.6.4";
const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..");
const migrationsDir = join(repoRoot, "supabase", "migrations");
const qaFile = join(__dirname, "m3-resend.sql");

async function importFromPackage() {
  try {
    const core = await import("@electric-sql/pglite");
    const citext = await import("@electric-sql/pglite/contrib/citext");
    const pgcrypto = await import("@electric-sql/pglite/contrib/pgcrypto");
    return {
      PGlite: core.PGlite,
      citext: citext.citext,
      pgcrypto: pgcrypto.pgcrypto,
    };
  } catch {
    return null;
  }
}

async function importFromTempInstall() {
  const cacheDir =
    process.env.PRIVATECHAT_PGLITE_CACHE ??
    join(os.tmpdir(), "privatechat-pglite-qa-deps");
  const pkgDir = join(cacheDir, "node_modules", "@electric-sql", "pglite");
  if (!existsSync(join(pkgDir, "package.json"))) {
    mkdirSync(cacheDir, { recursive: true });
    // Trên Windows Node hiện không spawn trực tiếp npm.cmd (EINVAL). Chạy
    // npm-cli.js bằng chính node binary — portable và không cần shell.
    const npmCli = join(
      dirname(process.execPath),
      "node_modules",
      "npm",
      "bin",
      "npm-cli.js",
    );
    console.log(
      `[harness] @electric-sql/pglite không có trong node_modules — cài tạm ${PGLITE_VERSION} vào ${cacheDir}`,
    );
    execFileSync(
      process.execPath,
      [
        npmCli,
        "install",
        "--prefix",
        cacheDir,
        `@electric-sql/pglite@${PGLITE_VERSION}`,
        "--no-save",
        "--silent",
      ],
      { stdio: "inherit" },
    );
  }
  const dist = join(pkgDir, "dist");
  const core = await import(pathToFileURL(join(dist, "index.js")).href);
  const citext = await import(
    pathToFileURL(join(dist, "contrib", "citext.js")).href
  );
  const pgcrypto = await import(
    pathToFileURL(join(dist, "contrib", "pgcrypto.js")).href
  );
  return {
    PGlite: core.PGlite,
    citext: citext.citext,
    pgcrypto: pgcrypto.pgcrypto,
  };
}

async function loadPglite() {
  return (await importFromPackage()) ?? (await importFromTempInstall());
}

function patchSql(sql) {
  return sql
    .replace(/pg_catalog\.coalesce/g, "coalesce") // PGlite parser limitation
    .replace(/pg_catalog\.nullif/g, "nullif") // cùng limitation với SQL constructs
    .replace(
      /^\s*create extension if not exists pg_cron;\s*$/gim,
      "-- PGlite harness: pg_cron extension stubbed below",
    );
}

function stripPsqlMeta(sql) {
  // psql meta commands (vd \set ON_ERROR_STOP) không phải SQL và PGlite reject.
  return sql
    .split(/\r?\n/)
    .filter((line) => !/^\s*\\/.test(line))
    .join("\n");
}

const bootstrapSql = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role supabase_auth_admin nologin;

create schema if not exists auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid,
  aud text,
  role text,
  email text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  raw_app_meta_data jsonb,
  raw_user_meta_data jsonb,
  created_at timestamptz,
  updated_at timestamptz
);

-- Mirror phần auth.uid() Supabase cần cho schema/RLS: đọc sub từ
-- request.jwt.claims GUC. QA impersonate bằng set_config cùng key này.
create or replace function auth.uid() returns uuid
language plpgsql
stable
as $$
declare
  v_claims text;
begin
  v_claims := current_setting('request.jwt.claims', true);
  if v_claims is null or v_claims = '' then return null; end if;
  return nullif((v_claims::jsonb)->>'sub', '')::uuid;
exception when others then
  return null;
end
$$;

create schema if not exists storage;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text,
  owner uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table storage.objects enable row level security;

create schema if not exists realtime;
create table realtime.messages (
  id bigint generated always as identity primary key,
  extension text,
  payload jsonb,
  event text,
  inserted_at timestamptz not null default now()
);
alter table realtime.messages enable row level security;
create or replace function realtime.topic() returns text
language sql stable as $$
  select nullif(current_setting('realtime.topic', true), '')
$$;
create publication supabase_realtime;

-- pg_cron schema stub đủ cho migrations schedule/unschedule idempotent. Job
-- không bao giờ chạy trong harness; QA scope là SQL logic, không scheduler.
create schema if not exists cron;
create table cron.job (
  jobid bigint generated always as identity primary key,
  jobname text unique,
  schedule text,
  command text
);
create or replace function cron.schedule(
  p_jobname text, p_schedule text, p_command text
) returns bigint language plpgsql as $$
declare
  v_id bigint;
begin
  insert into cron.job(jobname, schedule, command)
  values (p_jobname, p_schedule, p_command)
  on conflict (jobname) do update
    set schedule = excluded.schedule,
        command = excluded.command
  returning jobid into v_id;
  return v_id;
end
$$;
create or replace function cron.unschedule(p_jobname text)
returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = p_jobname;
  return found;
end
$$;
`;

async function main() {
  const { PGlite, citext, pgcrypto } = await loadPglite();
  const db = new PGlite({ extensions: { citext, pgcrypto } });
  const migrationNotices = [];
  const qaNotices = [];
  try {
    await db.exec(bootstrapSql);
    console.log("[harness] bootstrap Supabase-compatible stubs OK");

    const migrations = readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const idx65 = migrations.indexOf("0065_m3_backfill.sql");
    const idx66 = migrations.indexOf("0066_m3_resend.sql");
    if (idx65 < 0 || idx66 < 0 || idx66 <= idx65) {
      throw new Error("migration chain phải có 0066_m3_resend.sql sau 0065_m3_backfill.sql");
    }
    for (const file of migrations) {
      const sql = patchSql(readFileSync(join(migrationsDir, file), "utf8"));
      try {
        await db.exec(sql, {
          onNotice: (n) => migrationNotices.push(n.message ?? String(n)),
        });
        console.log(`[migrate] OK ${file}`);
      } catch (err) {
        console.error(`[migrate] FAIL ${file}: ${err.message}`);
        throw err;
      }
    }

    const qaSql = patchSql(stripPsqlMeta(readFileSync(qaFile, "utf8")));
    console.log("[qa] running scripts/qa/m3-resend.sql");
    await db.exec(qaSql, {
      onNotice: (n) => {
        const message = n.message ?? String(n);
        qaNotices.push(message);
        console.log(message);
      },
    });

    const passCount = qaNotices.filter((n) => n.startsWith("PASS:")).length;
    if (passCount === 0) {
      throw new Error("QA finished without any PASS notice — harness/test wiring bug");
    }
    console.log(`\nM3 resend QA PASS — ${passCount} assertions passed`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error("\nM3 resend QA FAIL");
  console.error(err?.stack ?? err);
  process.exitCode = 1;
});
