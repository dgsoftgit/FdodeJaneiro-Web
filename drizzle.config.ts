import { defineConfig } from 'drizzle-kit';

// Las migraciones se generan como SQL y `scripts/empaquetar-migraciones.ts` las mete en el Worker.
export default defineConfig({
  dialect: 'sqlite',
  driver: 'durable-sqlite',
  schema: './src/worker/db/schema.ts',
  out: './migraciones',
});
