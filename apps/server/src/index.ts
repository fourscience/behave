import { config } from './config.ts';
import { migrate, sql } from './db.ts';
import { recompute } from './workitems.ts';
import { startHub } from './hub.ts';
import { seedBuiltins } from './library.ts';
import { buildApp } from './app.ts';
import { reapStale, startLocalRunner } from './runners/jobs.ts';

await migrate();
const n = await seedBuiltins();
await startHub();
// Built-in flows can change between versions (new stages, new steps): bring open items up to date.
for (const { id } of await sql`select id from work_items where status = 'active'`) await recompute(id).catch(() => undefined);
const app = await buildApp({ logger: true });
await app.listen({ port: config.port, host: config.host });
app.log.info(`Helion API on :${config.port} (${n} built-in library items from ${config.toolkitDir})`);
// The server's own runner: builds run here unless LOCAL_RUNNER=false (ADR 0002).
setInterval(() => void reapStale().catch(() => undefined), 60_000);
if (await startLocalRunner(`http://127.0.0.1:${config.port}`)) app.log.info('Local runner started (LOCAL_RUNNER=false to turn it off)');
