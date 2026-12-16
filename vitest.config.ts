import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const resolveFromRoot = (relativePath: string): string =>
  fileURLToPath(new URL(relativePath, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@hmclash/clash-core': resolveFromRoot('./core/clash-core/src/index.ts'),
      '@hmclash/storage': resolveFromRoot('./storage/src/index.ts'),
      '@hmclash/shared': resolveFromRoot('./shared/src/index.ts'),
    },
  },
  test: {
    include: [
      'core/**/test/**/*.test.ts',
      'tests/**/*.test.ts',
      'features/**/test/**/*.test.ts',
      'storage/**/test/**/*.test.ts',
      'shared/**/test/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/oh_modules/**', '**/build/**'],
    coverage: {
      provider: 'v8',
      include: ['core/**/src/**/*.ts'],
      exclude: ['core/**/test/**', 'core/**/src/index.ts'],
    },
  },
});
