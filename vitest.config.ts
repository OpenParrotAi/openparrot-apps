import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Keep full Milkdown instances within CI's two-CPU budget.
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    maxWorkers: process.env.CI ? 1 : 4,
    // Mobile tooling uses node:test through npm run check --prefix e2e.
    exclude: [...configDefaults.exclude, 'e2e/**', 'third-party/**'],
  },
});
