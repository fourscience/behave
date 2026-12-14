import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    env: { LOCAL_RUNNER: 'true', ALLOW_LOCAL_REPOS: 'true', DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://helion@localhost:5433/helion_test' },
    testTimeout: 20000,
    hookTimeout: 30000,
    fileParallelism: false,
  },
});
