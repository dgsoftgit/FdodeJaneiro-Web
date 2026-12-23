// Copia las migraciones SQL de drizzle-kit a un modulo TS que el Durable Object aplica al arrancar.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const carpeta = new URL('../migraciones/', import.meta.url);
const archivos = readdirSync(carpeta).filter((a) => /^\d{4}_.*\.sql$/.test(a)).sort();
const lista = archivos.map((a) => ({
  nombre: a.replace(/\.sql$/, ''),
  pasos: readFileSync(new URL(a, carpeta), 'utf8').split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean),
}));
writeFileSync(new URL('../src/worker/db/migraciones.ts', import.meta.url),
  `// Generado por scripts/empaquetar-migraciones.ts: no editar a mano.\nexport const MIGRACIONES: { nombre: string; pasos: string[] }[] = ${JSON.stringify(lista, null, 2)};\n`);
console.log(`Migraciones empaquetadas: ${archivos.join(', ')}`);
