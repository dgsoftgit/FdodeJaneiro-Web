/**
 * Simula una noche muy cargada contra `wrangler dev` (nunca contra produccion):
 * 500 celulares con su WebSocket, 3 pedidos por mesa, barra, cocina y mozos con sus pantallas en vivo,
 * y al final cobro de todas las cuentas. Mide demoras, revisa los datos y, sobre todo, el CONSUMO
 * frente a los limites diarios del plan gratis de Cloudflare.
 *
 * Uso (base vacia): wrangler dev --port 8788 --persist-to <carpeta nueva> --var ADMIN_CLAVE_INICIAL:<clave>
 *        SIM_CLAVE=<clave> node scripts/simular-noche.ts [--url http://localhost:8788]
 */
import { readFileSync } from 'node:fs';
import { argumentos, entrar, URL_PRODUCCION } from './sesion.ts';

const a = argumentos();
const base = a.url ?? 'http://localhost:8788';
if (base.startsWith(URL_PRODUCCION) || !/^http:\/\/(localhost|127\.0\.0\.1)/.test(base)) throw new Error('La simulación es solo contra wrangler dev local.');
const clave = process.env.SIM_CLAVE;
if (!clave) throw new Error('Falta SIM_CLAVE (la ADMIN_CLAVE_INICIAL que se le dio a wrangler dev).');
const MESAS = Number(a.mesas ?? 500);
const DURACION = Number(a.segundos ?? 60) * 1000;

const admin = await entrar(base, 'admin', clave);
const json = async (r: Response) => { const d = await r.json(); if (!r.ok) throw new Error(JSON.stringify(d)); return d; };
const post = (f: typeof admin, ruta: string, body: unknown) =>
  f(ruta, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// Preparacion: la carta real con stock de sobra, dos mozos, barra, cocina y la caja abierta.
const carta = JSON.parse(readFileSync(new URL('../datos/carta-local.json', import.meta.url), 'utf8'));
for (const i of carta.insumos) i.cantidad = 1_000_000;
await json(await post(admin, '/api/admin/importar-carta', carta));
const claveSim = crypto.randomUUID();
for (const [usuario, rol] of [['sim1', 'mozo'], ['sim2', 'mozo'], ['simbarra', 'barra'], ['simcocina', 'cocina']]) {
  await json(await post(admin, '/api/admin/usuarios', { usuario, nombre: usuario, rol, clave: claveSim }));
}
await json(await post(admin, '/api/caja/abrir', { fondo: 0 }));
const postos = ((await json(await admin('/api/admin/respaldo'))).tablas.postos as { numero: number; token: string }[])
  .filter((p) => p.numero <= MESAS);
const productos = (carta.productos as { id: number }[]).map((p) => p.id);
const consumoAntes = await json(await admin('/api/admin/consumo'));

const demoras: Record<string, number[]> = {};
const fallas: Record<string, number> = {};
let llamadasApi = 0;
let avisos = 0;
async function pedir(nombre: string, ruta: string, cookie: string, body?: unknown) {
  const t = performance.now();
  llamadasApi++;
  const r = await fetch(base + ruta, body === undefined ? { headers: { cookie } }
    : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => null);
  (demoras[nombre] ??= []).push(performance.now() - t);
  if (!r.ok) fallas[`${nombre}: ${d?.error}`] = (fallas[`${nombre}: ${d?.error}`] ?? 0) + 1;
  return { ok: r.ok, d, cookie: r.headers.getSetCookie()[0]?.split(';')[0] ?? cookie };
}
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const azar = (n: number) => Math.floor(Math.random() * n);
const sockets: WebSocket[] = [];

/** Abre el WebSocket como lo hace la web y, como ella, vuelve a pedir lo que el aviso dice que cambio. */
function escuchar(ruta: string, cookie: string, alAviso: (tema: string) => void) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api${ruta}`, { headers: { cookie } } as unknown as string[]);
  ws.onmessage = (e) => { avisos++; alAviso(String(e.data)); };
  sockets.push(ws);
  return new Promise<void>((ok) => { ws.onopen = () => ok(); ws.onerror = () => { fallas['websocket'] = (fallas['websocket'] ?? 0) + 1; ok(); }; });
}

// Pantallas del personal: cada aviso de tickets hace que vuelvan a pedir su lista (como la web).
const pantalla = async (usuario: string, rutas: string[]) => {
  const f = (await pedir('login', '/api/login', '', { usuario, clave: claveSim })).cookie;
  // Como la web: los avisos seguidos se juntan en una sola recarga (700 ms).
  let esperando = false;
  await escuchar('/eventos', f, (tema) => {
    if (tema !== 'tickets' || esperando) return;
    esperando = true;
    setTimeout(() => { esperando = false; for (const r of rutas) void pedir(`pantalla ${r}`, r, f); }, 700);
  });
  return f;
};
const mozo1 = await pantalla('sim1', ['/api/tickets', '/api/cuentas', '/api/llamados']);
const mozo2 = await pantalla('sim2', ['/api/tickets', '/api/cuentas', '/api/llamados']);
await pantalla('simbarra', ['/api/tickets?sector=barra']);
await pantalla('simcocina', ['/api/tickets?sector=cocina']);

async function mesa(p: { numero: number; token: string }) {
  await dormir(azar(5000));
  const { cookie } = await pedir('entrar', '/api/cliente/entrar', '', { token: p.token });
  await escuchar('/cliente/eventos', cookie, (tema) => {
    if (tema === 'tickets') void pedir('cliente: cuenta (aviso)', '/api/cliente/cuenta', cookie);
    if (tema === 'carta') void pedir('cliente: carta (aviso)', '/api/cliente/carta', cookie);
  });
  await pedir('cliente: carta', '/api/cliente/carta', cookie);
  for (let k = 0; k < 3; k++) {
    await dormir(azar(DURACION / 3));
    await pedir('crear pedido', '/api/cliente/pedidos', cookie, {
      clave: crypto.randomUUID(), items: Array.from({ length: 1 + azar(3) }, () => ({ productoId: productos[azar(productos.length)]!, cantidad: 1 + azar(3), nota: '' })),
    });
  }
  if (Math.random() < 0.3) await pedir('llamar al mozo', '/api/cliente/llamados', cookie, { tipo: 'mozo' });
}
let fin = false;
async function atiende(f: string) {
  while (!fin) {
    const { d } = await pedir('tickets', '/api/tickets', f);
    for (const t of ((d ?? []) as { id: number }[]).slice(0, 20)) await pedir('atender', `/api/pedidos/${t.id}/atender`, f, {});
    for (const l of ((await pedir('llamados', '/api/llamados', f)).d ?? []) as { id: number }[]) await pedir('atender llamado', `/api/llamados/${l.id}/atender`, f, {});
    await dormir(1000);
  }
}

const inicio = Date.now();
const mozos = Promise.all([atiende(mozo1), atiende(mozo2)]);
await Promise.all(postos.map(mesa));
fin = true;
await mozos;
for (const t of (await pedir('tickets', '/api/tickets', mozo1)).d) await pedir('atender', `/api/pedidos/${t.id}/atender`, mozo1, {});
const abiertas = (await pedir('cuentas', '/api/cuentas', mozo1)).d as { id: number; total: number }[];
await Promise.all([mozo1, mozo2].map(async (f) => {
  for (let c = abiertas.pop(); c; c = abiertas.pop()) {
    await pedir('cobrar', `/api/cuentas/${c.id}/cobrar`, f, { totalEsperado: c.total, pagos: c.total ? [{ forma: 'efectivo', monto: c.total }] : [] });
  }
}));
await dormir(1500);
const segundos = (Date.now() - inicio) / 1000;
const consumo = await json(await admin('/api/admin/consumo'));
for (const ws of sockets) ws.close();

console.table(Object.fromEntries(Object.entries(demoras).map(([k, v]) => {
  v.sort((x, y) => x - y);
  const q = (x: number) => Math.round(v[Math.min(v.length - 1, Math.floor(v.length * x))]!);
  return [k, { cantidad: v.length, 'p50 ms': q(0.5), 'p95 ms': q(0.95), 'max ms': q(1) }];
})));
const datos = (await json(await admin('/api/admin/respaldo'))).tablas as Record<string, Record<string, unknown>[]>;
const pedidos = datos.pedidos!;
const resumen = {
  pedidos: pedidos.length, pendientes: pedidos.filter((p) => p.estado === 'pendiente').length,
  cuentasAbiertas: datos.cuentas!.filter((c) => c.cerrada_en === null).length,
  stockMal: datos.insumos!.filter((i) => i.cantidad as number !== 1_000_000_000
    + datos.movimientos_stock!.filter((m) => m.insumo_id === i.id && m.tipo !== 'ingreso').reduce((s, m) => s + (m.cantidad as number), 0)).length,
};
console.log('Datos finales:', resumen, `| avisos recibidos: ${avisos} | fallas:`, fallas);

// Consumo de la noche simulada (sin contar la preparacion).
const gasto = {
  pedidos: consumo.pedidos - consumoAntes.pedidos,
  filasLeidas: consumo.filasLeidas - consumoAntes.filasLeidas,
  filasEscritas: consumo.filasEscritas - consumoAntes.filasEscritas,
};
// Los latidos (1 cada 50 s por pantalla abierta) tambien cuentan como pedidos: 20 mensajes = 1 pedido.
const latidosPorHora = (sockets.length * 3600) / 50 / 20;
console.log(`\nCONSUMO (${MESAS} mesas, ${pedidos.length} pedidos, ${segundos.toFixed(0)} s):`);
for (const [k, v] of Object.entries(gasto)) {
  const lim = consumo.limitesDiarios[k];
  console.log(`  ${k}: ${v.toLocaleString('es')} de ${lim.toLocaleString('es')} por día (${((100 * v) / lim).toFixed(1)} %)`);
}
console.log(`  + latidos de ${sockets.length} pantallas: unos ${Math.round(latidosPorHora).toLocaleString('es')} pedidos por hora abiertas`);
if (a.detalle !== undefined) console.log('Consultas que más filas leen:', consumo.masLeidas);
// Despues de cobrar, el celular que vuelve a pedir la cuenta recibe "reescanear": es lo esperado.
delete fallas['cliente: cuenta (aviso): reescanear'];
const mal = Object.keys(fallas).length || resumen.pendientes || resumen.cuentasAbiertas || resumen.stockMal || pedidos.length !== postos.length * 3;
console.log(mal ? 'NO CUMPLE: revisar fallas o datos.' : 'Datos consistentes y sin fallas.');
process.exitCode = mal ? 1 : 0;
