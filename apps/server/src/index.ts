import { config } from './config.ts';
import { migrate } from './db.ts';
import { startHub } from './hub.ts';
import { seedBuiltins } from './library.ts';
import { buildApp } from './app.ts';

await migrate();
const n = await seedBuiltins();
await startHub();
const app = await buildApp({ logger: true });
await app.listen({ port: config.port, host: config.host });
app.log.info(`Behave API on :${config.port} (${n} built-in library items from ${config.toolkitDir})`);
