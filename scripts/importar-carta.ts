/**
 * Sube datos/carta-local.json a la version web (una sola vez: si ya hay carta, se rechaza).
 *
 * Uso: ADMIN_CLAVE=... node scripts/importar-carta.ts [--url http://localhost:8787]
 */
import { readFileSync } from 'node:fs';
import { argumentos, entrar, URL_PRODUCCION } from './sesion.ts';

const a = argumentos();
const base = a.url ?? URL_PRODUCCION;
const clave = process.env.ADMIN_CLAVE;
if (!clave) throw new Error('Falta ADMIN_CLAVE (la clave del usuario admin de la versión web).');
const datos = readFileSync(new URL('../datos/carta-local.json', import.meta.url), 'utf8');
const api = await entrar(base, a.usuario ?? 'admin', clave);
const r = await api('/api/admin/importar-carta', { method: 'POST', headers: { 'content-type': 'application/json' }, body: datos });
const d = await r.json();
if (!r.ok) throw new Error(d.mensaje);
console.log(`Importado en ${base}: ${d.categorias} categorías, ${d.productos} productos, ${d.insumos} insumos.`);
