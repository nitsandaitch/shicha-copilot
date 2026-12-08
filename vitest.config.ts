import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@shicha/shared': path.resolve(__dirname, 'packages/shared/src/index.ts')
    }
  },
  test: {
    environment: 'node',
    include: [
      'packages/**/__tests__/**/*.test.ts',
      'apps/**/__tests__/**/*.test.ts',
      'services/**/__tests__/**/*.test.ts'
    ],
    globals: false
  }
});
