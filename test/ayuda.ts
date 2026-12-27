import { env, runInDurableObject } from 'cloudflare:test';
import { hashClave } from '../src/worker/auth/claves.ts';
import type { Rol } from '../src/worker/auth/rutas.ts';
import type { BarDO } from '../src/worker/bar.ts';
import type { Env } from '../src/worker/contexto.ts';
import type { Base } from '../src/worker/db/conexion.ts';
import * as t from '../src/worker/db/schema.ts';
import { barDe } from '../src/worker/ubicacion.ts';

export const ENV = env as unknown as Env;
export const stub = () => barDe(ENV);

/**
 * Corre `fn` dentro del objeto del bar (acceso directo a la base) y despues vacia su cache,
 * porque la prueba pudo cambiar datos por fuera de la API.
 */
export async function enBar<T>(fn: (db: Base, bar: BarDO) => T): Promise<Awaited<T>> {
  return runInDurableObject(stub(), async (bar: BarDO) => {
    try {
      return await fn(bar.db, bar);
    } finally {
      bar.cache.vaciarTodo();
    }
  }) as Promise<Awaited<T>>;
}

let hash: string | undefined;
const TABLAS = [
  'correcciones_cobro', 'anulaciones', 'movimientos_stock', 'pedido_items', 'pagos', 'retiros_caja', 'llamados', 'pedidos', 'cuentas', 'turnos_caja', 'impresiones', 'cajas', 'pcs',
  'mozo_postos', 'sesiones_cliente', 'sesiones', 'intentos', 'recetas', 'productos', 'insumos', 'categorias', 'postos', 'usuarios',
  'configuracion', 'datos_fiscales',
];

/** Base limpia: 3 Postos, cerveza (stock 10, 1 por unidad) y gin tonic (60 ml de 1000). */
export async function limpiar() {
  hash ??= await hashClave('clave-de-prueba');
  const h = hash;
  await enBar((db, bar) => {
    const sql = bar.sqlCrudo;
    for (const tabla of TABLAS) sql.exec(`delete from ${tabla}`);
    sql.exec('delete from sqlite_sequence');
    db.insert(t.configuracion).values({ id: 1, controlStock: true }).run(); // las pruebas del limite de stock lo necesitan prendido
    db.insert(t.datosFiscales).values({ id: 1 }).run();
    db.insert(t.postos).values([1, 2, 3].map((n) => ({ numero: n, token: `qr-${n}` }))).run();
    db.insert(t.usuarios).values((['admin', 'gerencia', 'mozo', 'barra', 'cajero'] as const)
      .map((rol) => ({ usuario: rol, nombre: rol, rol, claveHash: h }))).run();
    db.insert(t.categorias).values({ nombre: 'Bebidas' }).run();
    db.insert(t.productos).values([
      { categoriaId: 1, nombre: 'Cerveza', precioCentavos: 1000 }, { categoriaId: 1, nombre: 'Gin tonic', precioCentavos: 2500 }]).run();
    db.insert(t.insumos).values([
      { nombre: 'Lata', unidad: 'unidad', cantidad: 10 }, { nombre: 'Gin', unidad: 'ml', cantidad: 1000 }]).run();
    db.insert(t.recetas).values([
      { productoId: 1, insumoId: 1, cantidad: 1 }, { productoId: 2, insumoId: 2, cantidad: 60 }]).run();
    db.insert(t.cajas).values([{ nombre: 'Caja 1' }, { nombre: 'Caja 2' }]).run();
    // La caja 1 arranca abierta (sin fondo) para poder cobrar; las pruebas de caja la manejan ellas.
    db.insert(t.turnosCaja).values({ abiertoPor: 1, fondoCentavos: 0 }).run();
  });
}

export type Metodo = 'GET' | 'POST' | 'PUT' | 'DELETE';
let ipN = 1;

/** Un navegador con sus cookies. Cada uno sale desde su propia IP, salvo que se diga otra. */
export class Navegador {
  cookies: Record<string, string> = {};
  ip = `10.0.${Math.floor(ipN / 250)}.${ipN++ % 250}`;

  async respuesta(method: Metodo, ruta: string, body?: unknown, headers: Record<string, string> = {}) {
    const cookie = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    const r = await stub().fetch(new Request(`http://bar.test${ruta}`, {
      method,
      headers: { 'cf-connecting-ip': this.ip, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    for (const c of r.headers.getSetCookie()) {
      const [par, ...attrs] = c.split(';');
      const i = par!.indexOf('=');
      const nombre = par!.slice(0, i).trim();
      const borrar = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a)) || par!.slice(i + 1) === '';
      if (borrar) delete this.cookies[nombre];
      else this.cookies[nombre] = par!.slice(i + 1);
    }
    return r;
  }

  async pedir(method: Metodo, ruta: string, body?: unknown) {
    const r = await this.respuesta(method, ruta, body);
    const texto = await r.text();
    let cuerpo: unknown = null;
    try { cuerpo = texto ? JSON.parse(texto) : null; } catch { cuerpo = texto; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { estado: r.status, cuerpo: cuerpo as any, headers: r.headers };
  }
  get(ruta: string) { return this.pedir('GET', ruta); }
  post(ruta: string, body?: unknown) { return this.pedir('POST', ruta, body); }
  put(ruta: string, body?: unknown) { return this.pedir('PUT', ruta, body); }
  delete(ruta: string) { return this.pedir('DELETE', ruta); }
}

export async function personal(rol: Rol) {
  const n = new Navegador();
  const r = await n.post('/api/login', { usuario: rol, clave: 'clave-de-prueba' });
  if (r.estado !== 200) throw new Error(JSON.stringify(r));
  return n;
}
/** Un mozo cargando pedidos para un Posto. */
export async function mesa(posto: number) {
  return Object.assign(await personal('mozo'), { posto });
}
export type Mesa = Awaited<ReturnType<typeof mesa>>;
export const pedir = (m: Mesa, productoId: number, cantidad: number, clave: string = crypto.randomUUID()) =>
  m.post(`/api/postos/${m.posto}/pedidos`, { clave, items: [{ productoId, cantidad, nota: 'sin hielo' }] });
/** Cuenta abierta del Posto, o null. */
export const cuentaDe = async (m: Mesa) => (await m.get(`/api/postos/${m.posto}/cuenta`)).cuerpo.cuenta;

export const stock = (insumo: number) => enBar((db) => db.select().from(t.insumos).all().find((i) => i.id === insumo)!.cantidad);

/** Cuerpo de un cobro en efectivo por el total. */
export const cobro = (total: number) => ({ totalEsperado: total, pagos: total ? [{ forma: 'efectivo', monto: total }] : [] });
