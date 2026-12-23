import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// En desarrollo, /api (y los WebSocket de avisos) los atiende `wrangler dev` en el puerto 8787.
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { proxy: { '/api': { target: 'http://localhost:8787', ws: true } } },
});
