import { and, eq, gte, lt, ne } from 'drizzle-orm';
import { z } from 'zod';
import { exigirRol } from '../auth/rutas.ts';
import type { App, Bar } from '../contexto.ts';
import type { Base } from '../db/conexion.ts';
import { configuracion, cuentas, pagos, pedidoItems, pedidos, postos, usuarios } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';

const dia = z.iso.date();
const HORA = 3600_000;

/** Percentil con interpolacion lineal (como percentile_cont de PostgreSQL). `v` ordenado. */
function percentil(v: number[], p: number) {
  if (!v.length) return null;
  const x = (v.length - 1) * p;
  const i = Math.floor(x);
  return i + 1 < v.length ? v[i]! + (v[i + 1]! - v[i]!) * (x - i) : v[i]!;
}

/** n, promedio, mediana, p90 (en segundos) y % atendido antes de ponerse en rojo. */
function medidas(segs: number[], objetivoSeg: number) {
  const v = [...segs].sort((a, b) => a - b);
  const n = v.length;
  return {
    n,
    promedio: n ? v.reduce((s, x) => s + x, 0) / n : null,
    mediana: percentil(v, 0.5),
    p90: percentil(v, 0.9),
    dentro: n ? (100 * v.filter((x) => x <= objetivoSeg).length) / n : null,
  };
}

function agrupar<T, K>(lista: T[], clave: (x: T) => K) {
  const m = new Map<K, T[]>();
  for (const x of lista) {
    const k = clave(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(x);
  }
  return m;
}

/**
 * Indicadores de las jornadas `desde`..`hasta`. La madrugada cuenta en la jornada anterior.
 * `huso`: diferencia con UTC en horas (Paraguay: -3, todo el año).
 */
export function periodo(db: Base, desde: string, hasta: string, huso?: number) {
  const c = db.select().from(configuracion).get()!;
  const h = huso ?? c.husoHorario;
  const limite = (d: string, dias: number) => new Date(Date.parse(d) + dias * 24 * HORA + (c.horaJornada - h) * HORA);
  const inicio = limite(desde, 0);
  const fin = limite(hasta, 1);
  const local = (f: Date) => new Date(f.getTime() + h * HORA);
  const objetivo = c.minutosRojo * 60;

  const lista = db.select({
    id: pedidos.id, estado: pedidos.estado, creadoEn: pedidos.creadoEn, atendidoEn: pedidos.atendidoEn,
    mozo: usuarios.nombre, mozoId: pedidos.atendidoPor, posto: postos.numero,
  }).from(pedidos).innerJoin(cuentas, eq(cuentas.id, pedidos.cuentaId)).innerJoin(postos, eq(postos.id, cuentas.postoId))
    .leftJoin(usuarios, eq(usuarios.id, pedidos.atendidoPor))
    .where(and(gte(pedidos.creadoEn, inicio), lt(pedidos.creadoEn, fin))).all();
  const items = db.select({ pedidoId: pedidoItems.pedidoId, nombre: pedidoItems.nombre, precio: pedidoItems.precioCentavos,
    cantidad: pedidoItems.cantidad, anuladas: pedidoItems.anuladas })
    .from(pedidoItems).innerJoin(pedidos, eq(pedidos.id, pedidoItems.pedidoId))
    .where(and(gte(pedidos.creadoEn, inicio), lt(pedidos.creadoEn, fin), ne(pedidos.estado, 'cancelado'))).all();

  // Tiempos: desde que se pidio hasta "Atendido". Los cancelados no cuentan.
  const atendidos = lista.filter((p) => p.estado === 'atendido' && p.atendidoEn)
    .map((p) => ({ ...p, seg: (p.atendidoEn!.getTime() - p.creadoEn.getTime()) / 1000 }));
  const porGrupo = <K>(clave: (x: (typeof atendidos)[number]) => K) =>
    [...agrupar(atendidos, clave)].map(([k, xs]) => ({ clave: k, ...medidas(xs.map((x) => x.seg), objetivo) }));

  const hora = (f: Date) => local(f).getUTCHours();
  const porHora = porGrupo((x) => hora(x.creadoEn)).sort((a, b) => (a.clave - c.horaJornada + 24) % 24 - (b.clave - c.horaJornada + 24) % 24);
  const porMozo = [...agrupar(atendidos.filter((x) => x.mozoId !== null), (x) => x.mozoId)]
    .map(([, xs]) => ({ clave: xs[0]!.mozo!, ...medidas(xs.map((x) => x.seg), objetivo) }))
    .sort((a, b) => b.n - a.n || a.clave.localeCompare(b.clave));
  const porPosto = porGrupo((x) => x.posto).sort((a, b) => (b.promedio ?? 0) - (a.promedio ?? 0)).slice(0, 20);

  const validos = lista.filter((p) => p.estado !== 'cancelado');
  const jornadaDe = new Map(validos.map((p) => [p.id, new Date(local(p.creadoEn).getTime() - c.horaJornada * HORA).toISOString().slice(0, 10)]));
  const importe = (i: (typeof items)[number]) => i.precio * (i.cantidad - i.anuladas);
  const porJornada = [...agrupar(items, (i) => jornadaDe.get(i.pedidoId)!)]
    .map(([clave, xs]) => ({ clave, n: new Set(xs.map((x) => x.pedidoId)).size, ventas: xs.reduce((s, x) => s + importe(x), 0) }))
    .sort((a, b) => a.clave.localeCompare(b.clave));
  const productos = [...agrupar(items, (i) => i.nombre)]
    .map(([clave, xs]) => ({ clave, unidades: xs.reduce((s, x) => s + x.cantidad - x.anuladas, 0), ventas: xs.reduce((s, x) => s + importe(x), 0) }))
    .sort((a, b) => b.ventas - a.ventas).slice(0, 50);

  // Cobrado segun la hora de cobro (la jornada en que entro la plata).
  const cobros = db.select({ forma: pagos.forma, cuentaId: pagos.cuentaId, monto: pagos.montoCentavos }).from(pagos)
    .where(and(gte(pagos.creadoEn, inicio), lt(pagos.creadoEn, fin))).all();
  const porFormaPago = [...agrupar(cobros, (p) => p.forma)]
    .map(([clave, xs]) => ({ clave, cuentas: new Set(xs.map((x) => x.cuentaId)).size, monto: xs.reduce((s, x) => s + x.monto, 0) }))
    .sort((a, b) => b.monto - a.monto);

  return {
    objetivoMinutos: c.minutosRojo, tiempos: medidas(atendidos.map((x) => x.seg), objetivo), porHora, porMozo, porPosto, porJornada, productos, porFormaPago,
    ventas: items.reduce((s, x) => s + importe(x), 0), pedidos: validos.length, cancelados: lista.length - validos.length,
  };
}

export function rutasMetricas(app: App, { db }: Bar) {
  app.get('/api/gerencia/periodo', (c) => {
    exigirRol(db, c, 'gerencia', 'admin');
    const { desde, hasta } = z.object({ desde: dia, hasta: dia }).parse(c.req.query());
    const dias = (Date.parse(hasta) - Date.parse(desde)) / 86_400_000;
    if (dias < 0 || dias > 366) throw new ErrorNegocio(400, 'rango', 'El período debe ir de 1 día a 1 año.');
    return c.json(periodo(db, desde, hasta));
  });
}
