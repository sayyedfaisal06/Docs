import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Starting the in-memory Postgres and hashing passwords take a while on a busy computer.
    testTimeout: 20_000,
    hookTimeout: 30_000,
    env: {
      LOG_LEVEL: 'silent',
    },
  },
});
