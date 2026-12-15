import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_APP_SECRET = 'dev-only-insecure-secret-change-me';

const here = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? '0.0.0.0',
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://helion@localhost:5433/helion',
  // Used to encrypt provider keys and integration tokens at rest. Set it in production.
  appSecret: process.env.APP_SECRET ?? DEFAULT_APP_SECRET,
  publicUrl: process.env.PUBLIC_URL ?? 'http://localhost:5173',
  secureCookies: process.env.NODE_ENV === 'production',
  toolkitDir: process.env.TOOLKIT_DIR ?? path.resolve(here, '../../../toolkit'),
  migrationsDir: path.resolve(here, '../migrations'),
  publicDir: path.resolve(here, '../public'),
  // Optional default provider keys; a project can add its own in Settings.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  openaiApiKey: process.env.OPENAI_API_KEY,
  // The server's own runner (ADR 0002): runs builder harnesses on this machine. For demos and small installs.
  // Off unless asked for: a harness on this machine can run any command as the server's user.
  localRunner: process.env.LOCAL_RUNNER === 'true',
  // Repositories by local path or file:// (tests, demos). Otherwise only https:// and ssh:// remotes are cloned.
  allowLocalRepos: process.env.ALLOW_LOCAL_REPOS === 'true',
  runnerScript: path.resolve(here, '../runner/helion-runner.mjs'),
};

// Base URLs of GitHub for the GitHub App. Read at call time so tests (and operators) can point them elsewhere.
export const githubUrl = () => (process.env.GITHUB_URL || 'https://github.com').replace(/\/+$/, '');
export const githubApiUrl = () => (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');

/** The GitHub App holds a private key, so it is never encrypted with the built-in development secret in production. */
export function assertAppSecretSet() {
  if (process.env.NODE_ENV === 'production' && (config.appSecret.trim() === '' || config.appSecret === DEFAULT_APP_SECRET)) {
    throw Object.assign(new Error('Set APP_SECRET before using the GitHub App'), { statusCode: 400 });
  }
}
