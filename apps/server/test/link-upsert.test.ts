// Regression (work/0002): upsertLink and upsertRef failed once Postgres planned them generically (from the 6th run on a
// pooled connection) with "there is no unique or exclusion constraint matching the ON CONFLICT specification".
// The test forces generic plans on every connection, so it fails on the first call instead of the sixth.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, migrate, useDatabase } from '../src/db.ts';
import { config } from '../src/config.ts';
import { upsertLink } from '../src/integrations/index.ts';
import { upsertRef } from '../src/routes/integrations.ts';

let projectId = '';
const db = () => new URL(config.databaseUrl).pathname.slice(1);

beforeAll(async () => {
  await sql.unsafe(`alter database "${db()}" reset plan_cache_mode`); // heals a run killed before afterAll
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate();
  [{ id: projectId }] = await sql`insert into projects (key, name) values ('UPS', 'Upserts') returning id`;
  await sql.unsafe(`alter database "${db()}" set plan_cache_mode = force_generic_plan`);
  const old = sql;
  useDatabase(config.databaseUrl);
  await old.end();
});
afterAll(async () => {
  await sql.unsafe(`alter database "${db()}" reset plan_cache_mode`);
  await sql.end();
});

describe('link upserts under generic plans', () => {
  it('runs on a generic-plan connection', async () => {
    const [{ plan_cache_mode }] = await sql`show plan_cache_mode`;
    expect(plan_cache_mode).toBe('force_generic_plan');
  });

  it('upsertLink inserts, then updates the same PR many times', async () => {
    for (let i = 0; i < 8; i++) {
      await upsertLink(projectId, null, 'github_pr', { external_id: '42', url: 'https://example.test/pr/42', title: `PR v${i}`, state: 'open' });
    }
    const rows = await sql`select title from external_links where project_id = ${projectId} and kind = 'github_pr'`;
    expect(rows.map((r) => r.title)).toEqual(['PR v7']);
  });

  it('upsertRef inserts, then updates the same reference many times', async () => {
    for (let i = 0; i < 8; i++) {
      await upsertRef(projectId, null, 'url', { external_id: 'https://example.test/page', url: 'https://example.test/page', title: `Page v${i}`, state: '' }, null, true);
    }
    const rows = await sql`select title from external_links where project_id = ${projectId} and kind = 'url'`;
    expect(rows.map((r) => r.title)).toEqual(['Page v7']);
  });
});
