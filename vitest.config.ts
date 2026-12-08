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
      'packages/**/__tests__/**/*.test.{ts,tsx}',
      'apps/**/__tests__/**/*.test.{ts,tsx}',
      'services/**/__tests__/**/*.test.{ts,tsx}'
    ],
    globals: false
  }
});
