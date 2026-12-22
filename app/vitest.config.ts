import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    pool: 'forks',
    include: ['server/__tests__/**/*.test.ts', 'src/__tests__/**/*.test.ts'],
    setupFiles: ['./server/__tests__/setupEnv.ts'],
    testTimeout: 20000,
  },
});
