import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Mammoth has a build of its own for browsers, which tests should use too.
  resolve: { alias: { mammoth: 'mammoth/mammoth.browser.js' } },
  test: { environment: 'jsdom', include: ['test/**/*.test.ts'] },
});
