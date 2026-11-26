// Step 6.1 backup/restore drill (NFR-08), local stack only.
// Dumps the application schemas, restores them into a second database on the
// same container, compares row counts, then deletes the copy and the dump.
// Nothing here is a production backup, and the dump is never written into the repo.
//
// The side database cannot install pg_cron (that extension only loads in the
// database named by cron.database_name, which is "postgres" here). Realtime
// functions set a parameter this server image refuses. Both are left out of
// the copy. A restore that replaces the "postgres" database gets them back
// from a full dump taken without those exclusions.
//
//   node scripts/backup-restore-drill.mjs

import { execFileSync } from "node:child_process";

const container = "supabase_db_smartentry";
const dump = "/tmp/se-restore-drill.dump";
const list = "/tmp/se-restore-drill.list";
const copy = "se_restore_drill";
const schemas = [
  "auth",
  "extensions",
  "graphql",
  "graphql_public",
  "private",
  "public",
  "storage",
  "supabase_functions",
  "supabase_migrations",
];

function docker(args) {
  return execFileSync("docker", ["exec", container, ...args], {
    encoding: "utf8",
  });
}

function counts(database) {
  const sql = `
    select 'organizations' as t, count(*) from public.organizations
    union all select 'events', count(*) from public.events
    union all select 'orders', count(*) from public.orders
    union all select 'tickets', count(*) from public.tickets
    union all select 'users', count(*) from auth.users
    order by 1`;
  const raw = docker([
    "psql", "-U", "postgres", "-d", database, "-At", "-c", sql,
  ]);
  return Object.fromEntries(
    raw.trim().split(/\r?\n/).filter(Boolean).map((line) => {
      const [table, count] = line.split("|");
      return [table, Number(count)];
    }),
  );
}

docker(["rm", "-f", dump, list]);
docker([
  "pg_dump", "-U", "postgres", "-d", "postgres", "-Fc", "--no-owner", "--no-privileges",
  "--exclude-extension=pg_cron",
  ...schemas.flatMap((schema) => ["--schema", schema]),
  "-f", dump,
]);
docker([
  "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1",
  "-c", `drop database if exists ${copy} with (force)`,
  "-c", `create database ${copy}`,
]);
docker([
  "sh", "-c",
  `pg_restore -l ${dump} | grep -v ' SCHEMA - public ' > ${list}`,
]);

let restoreFailed = false;
try {
  docker([
    "pg_restore", "-U", "postgres", "-d", copy,
    "--no-owner", "--exit-on-error", "-L", list, dump,
  ]);
} catch (error) {
  restoreFailed = true;
  const message = error.stderr?.toString() || error.message;
  console.error(message.trim());
}

if (restoreFailed) {
  process.exitCode = 1;
} else {
  const source = counts("postgres");
  const restored = counts(copy);
  const same = JSON.stringify(source) === JSON.stringify(restored);
  console.log(JSON.stringify({ source, restored, same }));
  if (!same) process.exitCode = 1;
}

docker([
  "psql", "-U", "postgres", "-d", "postgres", "-c",
  `drop database if exists ${copy} with (force)`,
]);
docker(["rm", "-f", dump, list, "/tmp/se-public.dump", "/tmp/se-public.list", "/tmp/se-app.dump", "/tmp/se-app.list"]);
