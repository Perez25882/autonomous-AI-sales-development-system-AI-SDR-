import { defineConfig } from 'vitest/config';

const shared = { environment: 'node', unstubEnvs: true };

export default defineConfig({
  test: {
    projects: [
      { test: { ...shared, name: 'unit', include: ['tests/unit/**/*.test.js'] } },
      {
        test: {
          ...shared,
          name: 'integration',
          include: ['tests/integration/**/*.test.js'],
          testTimeout: 20000,
          hookTimeout: 60000,
        },
      },
    ],
  },
});
