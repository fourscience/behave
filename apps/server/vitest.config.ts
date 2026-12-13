import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://behave@localhost:5433/behave_test' },
    testTimeout: 20000,
    hookTimeout: 30000,
    fileParallelism: false,
  },
});
