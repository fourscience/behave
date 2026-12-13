import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import { config } from './config.ts';

export type Sql = postgres.Sql<{}>;

export let sql: Sql = postgres(config.databaseUrl, {
  onnotice: () => {},
  max: 10,
  transform: { undefined: null },
});

export function useDatabase(url: string) {
  sql = postgres(url, { onnotice: () => {}, max: 5, transform: { undefined: null } });
  return sql;
}

export async function migrate(db: Sql = sql) {
  await db`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const done = new Set((await db<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
  const files = fs.readdirSync(config.migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const body = fs.readFileSync(path.join(config.migrationsDir, file), 'utf8');
    await db.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`insert into schema_migrations (name) values (${file})`;
    });
  }
}
