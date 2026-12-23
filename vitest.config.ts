import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: './src/worker/index.ts',
      remoteBindings: false,
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: { bindings: { PUBLIC_URL: 'http://bar.test' } },
    }),
  ],
  // Todos los tests usan el mismo objeto del bar: de a un archivo.
  test: { include: ['test/**/*.test.ts'], fileParallelism: false, testTimeout: 30000 },
});
