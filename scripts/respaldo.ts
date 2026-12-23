/**
 * Baja un respaldo completo de la version web a respaldos/ (para guardarlo en GitHub cuando se pida).
 *
 * Uso: ADMIN_CLAVE=... node scripts/respaldo.ts [--url http://localhost:8787]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { argumentos, entrar, URL_PRODUCCION } from './sesion.ts';

const a = argumentos();
const base = a.url ?? URL_PRODUCCION;
const clave = process.env.ADMIN_CLAVE;
if (!clave) throw new Error('Falta ADMIN_CLAVE (la clave del usuario admin de la versión web).');
const api = await entrar(base, a.usuario ?? 'admin', clave);
const r = await api('/api/admin/respaldo');
if (!r.ok) throw new Error(`No se pudo bajar el respaldo: ${r.status}`);
const texto = await r.text();
const d = JSON.parse(texto) as { tablas: Record<string, unknown[]> };
// Hora de Paraguay (UTC-3) en el nombre del archivo.
const hora = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const archivo = new URL(`../respaldos/fdodejaneiro-web-${hora}.json`, import.meta.url);
mkdirSync(new URL('../respaldos/', import.meta.url), { recursive: true });
writeFileSync(archivo, texto);
console.log(`Respaldo guardado: respaldos/fdodejaneiro-web-${hora}.json`);
console.log(Object.entries(d.tablas).map(([t, f]) => `${t}: ${f.length}`).join(', '));
