import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type { BaseOTx, Tx } from '../db/conexion.ts';
import { configuracion, insumos, movimientosStock, pedidoItems, recetas } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import { enLotes, filasPorLote } from '../db/lotes.ts';

// Las cuentas se hacen en milesimas enteras, igual que se guardan, para no acumular errores de redondeo.
const mil = (x: number) => Math.round(x * 1000);

/** Insumos con su cantidad (en milesimas). Ya no hace falta bloquearlos: el objeto hace una operacion a la vez. */
function cantidades(tx: Tx, ids: number[]) {
  return new Map(tx.select({ id: insumos.id, cantidad: insumos.cantidad }).from(insumos)
    .where(inArray(insumos.id, ids)).all().map((i) => [i.id, mil(i.cantidad)]));
}

/** ¿El cambio de stock hizo pasar algun producto de disponible a agotado, o al reves? */
function cambioDisponibilidad(tx: Tx, antes: Map<number, number>, despues: Map<number, number>) {
  const ids = [...antes.keys()];
  if (!ids.length) return false;
  return tx.select({ insumoId: recetas.insumoId, cantidad: recetas.cantidad }).from(recetas).where(inArray(recetas.insumoId, ids)).all()
    .some((r) => (antes.get(r.insumoId)! >= mil(r.cantidad)) !== (despues.get(r.insumoId)! >= mil(r.cantidad)));
}

/** Suma (o resta) cantidades a los insumos y deja el movimiento. `filas` en milesimas, con signo. */
function mover(tx: Tx, filas: { insumoId: number; delta: number }[], mov: Omit<typeof movimientosStock.$inferInsert, 'insumoId' | 'cantidad'>) {
  const antes = cantidades(tx, filas.map((f) => f.insumoId));
  for (const f of filas) {
    tx.update(insumos).set({ cantidad: sql`${insumos.cantidad} + ${f.delta}` }).where(eq(insumos.id, f.insumoId)).run();
  }
  for (const lote of enLotes(filas, filasPorLote(9))) {
    tx.insert(movimientosStock).values(lote.map((f) => ({ ...mov, insumoId: f.insumoId, cantidad: f.delta / 1000 }))).run();
  }
  const despues = new Map([...antes].map(([id, c]) => [id, c + filas.filter((f) => f.insumoId === id).reduce((s, f) => s + f.delta, 0)]));
  return cambioDisponibilidad(tx, antes, despues);
}

/** ¿El bar rechaza los pedidos sin stock? (Admin, Configuracion) */
export const controlaStock = (db: BaseOTx) => db.select({ v: configuracion.controlStock }).from(configuracion).get()?.v ?? false;

/** Descuenta lo que usa el pedido ya guardado; sin control de stock puede quedar negativo. Devuelve si cambio la disponibilidad de la carta. */
export function descontar(tx: Tx, pedidoId: number) {
  const items = tx.select({ productoId: pedidoItems.productoId, nombre: pedidoItems.nombre, cantidad: pedidoItems.cantidad })
    .from(pedidoItems).where(eq(pedidoItems.pedidoId, pedidoId)).all();
  const recs = tx.select().from(recetas).where(inArray(recetas.productoId, [...new Set(items.map((i) => i.productoId))])).all();
  if (!recs.length) return false;
  const necesidad = new Map<number, number>();
  for (const i of items) {
    for (const r of recs.filter((x) => x.productoId === i.productoId)) {
      necesidad.set(r.insumoId, (necesidad.get(r.insumoId) ?? 0) + mil(r.cantidad) * i.cantidad);
    }
  }
  const hay = controlaStock(tx) ? cantidades(tx, [...necesidad.keys()]) : null;
  const cortos = new Set(hay ? [...necesidad].filter(([id, n]) => hay.get(id)! < n).map(([id]) => id) : []);
  if (cortos.size) {
    const productos = new Map(items.filter((i) => recs.some((r) => r.productoId === i.productoId && cortos.has(r.insumoId)))
      .map((i) => [i.productoId, { id: i.productoId, nombre: i.nombre }]));
    const lista = [...productos.values()];
    throw new ErrorNegocio(409, 'sin_stock', `No alcanza el stock para: ${lista.map((f) => f.nombre).join(', ')}.`, { productos: lista });
  }
  return mover(tx, [...necesidad].map(([insumoId, n]) => ({ insumoId, delta: -n })), { tipo: 'venta', pedidoId });
}

/** Lo que el pedido todavia tiene descontado, por insumo, en milesimas (ventas menos devoluciones ya hechas). */
function netoDelPedido(tx: Tx, pedidoId: number) {
  const filas = tx.select({ insumoId: movimientosStock.insumoId, cantidad: movimientosStock.cantidad }).from(movimientosStock)
    .where(and(eq(movimientosStock.pedidoId, pedidoId), inArray(movimientosStock.tipo, ['venta', 'devolucion']))).all();
  const neto = new Map<number, number>();
  for (const f of filas) neto.set(f.insumoId, (neto.get(f.insumoId) ?? 0) - mil(f.cantidad));
  return new Map([...neto].filter(([, n]) => n > 0));
}

function reponer(tx: Tx, pedidoId: number, usuarioId: number, filas: { insumoId: number; delta: number }[], nota: string) {
  if (!filas.length) return false;
  mover(tx, filas, { tipo: 'devolucion', pedidoId, usuarioId, nota });
  return true;
}

/**
 * Pedido cancelado: devuelve lo que realmente se desconto (aunque la receta haya cambiado despues),
 * menos lo que ya se devolvio por unidades anuladas. Devuelve si hubo cambios de stock.
 */
export function devolver(tx: Tx, pedidoId: number, usuarioId: number) {
  return reponer(tx, pedidoId, usuarioId, [...netoDelPedido(tx, pedidoId)].map(([insumoId, delta]) => ({ insumoId, delta })), 'Pedido cancelado');
}

/** Unidades anuladas de un producto: devuelve su receta por unidad, sin pasar de lo que el pedido tiene descontado. */
export function devolverUnidades(tx: Tx, pedidoId: number, productoId: number, unidades: number, usuarioId: number) {
  const neto = netoDelPedido(tx, pedidoId);
  const filas = tx.select().from(recetas).where(eq(recetas.productoId, productoId)).all()
    .filter((r) => neto.has(r.insumoId))
    .map((r) => ({ insumoId: r.insumoId, delta: Math.min(mil(r.cantidad) * unidades, neto.get(r.insumoId)!) }));
  return reponer(tx, pedidoId, usuarioId, filas, 'Unidades anuladas');
}

/** Productos que no se podrian preparar con el stock actual. */
export function agotados(db: BaseOTx) {
  return new Set(db.selectDistinct({ id: recetas.productoId }).from(recetas).innerJoin(insumos, eq(insumos.id, recetas.insumoId))
    .where(lt(insumos.cantidad, recetas.cantidad)).all().map((x) => x.id));
}

export { mover as moverStock };
