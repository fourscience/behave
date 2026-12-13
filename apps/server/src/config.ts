import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? '0.0.0.0',
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://behave@localhost:5433/behave',
  // Used to encrypt provider keys and integration tokens at rest. Set it in production.
  appSecret: process.env.APP_SECRET ?? 'dev-only-insecure-secret-change-me',
  publicUrl: process.env.PUBLIC_URL ?? 'http://localhost:5173',
  secureCookies: process.env.NODE_ENV === 'production',
  toolkitDir: process.env.TOOLKIT_DIR ?? path.resolve(here, '../../../toolkit'),
  migrationsDir: path.resolve(here, '../migrations'),
  publicDir: path.resolve(here, '../public'),
  // Optional default provider keys; a project can add its own in Settings.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  openaiApiKey: process.env.OPENAI_API_KEY,
};
