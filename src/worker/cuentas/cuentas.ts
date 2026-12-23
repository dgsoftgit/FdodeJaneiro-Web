import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Base, BaseOTx } from '../db/conexion.ts';
import { cuentas, pagos, pedidos, postos, sesionesCliente } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import { pedidosDeCuenta } from '../pedidos/pedidos.ts';
import { turnoParaUsar } from '../caja/caja.ts';
import { cerrarLlamados } from '../llamados/llamados.ts';
import { recalcularCuenta, totalCuenta } from './resumen.ts';

export { totalCuenta };

export function cuentaAbierta(db: BaseOTx, postoId: number) {
  const c = db.select({ id: cuentas.id, abiertaEn: cuentas.abiertaEn }).from(cuentas)
    .where(and(eq(cuentas.postoId, postoId), isNull(cuentas.cerradaEn))).get();
  if (!c) return null;
  return { ...c, total: totalCuenta(db, c.id), pedidos: pedidosDeCuenta(db, c.id) };
}

export function cuentasAbiertas(db: BaseOTx) {
  // Usa el resumen guardado en cada cuenta (no recorre pedidos) y el indice de cuentas abiertas
  // (no recorre las cuentas cerradas de noches anteriores ni los 505 Postos). Se ordena aca.
  return db.all<{ id: number; posto: number; abiertaEn: number; total: number; pendientes: number }>(sql`
    select cuentas.id, postos.numero as posto, cuentas.abierta_en as abiertaEn, cuentas.total_centavos as total, cuentas.pendientes
    from cuentas indexed by una_cuenta_abierta_por_posto join postos on postos.id = cuentas.posto_id
    where cuentas.cerrada_en is null`).map((f) => ({ ...f, abiertaEn: new Date(f.abiertaEn) })).sort((x, y) => x.posto - y.posto);
}

export type Pago = { forma: 'efectivo' | 'debito' | 'credito' | 'transferencia' | 'qr'; monto: number; recibido?: number };

/**
 * Cierra la cuenta y registra como se pago (una o varias formas que suman el total).
 * Con `pedidoId` es "Atendido y Cobrado": cierra tambien ese ticket. Todo o nada.
 */
export function cobrar(db: Base, cuentaId: number, mozoId: number, totalEsperado: number, formas: Pago[], pedidoId?: number) {
  return db.transaction((tx) => {
    const cuenta = tx.select().from(cuentas).where(eq(cuentas.id, cuentaId)).get();
    if (!cuenta) throw new ErrorNegocio(404, 'no_existe', 'Esa cuenta no existe.');
    if (cuenta.cerradaEn) return { postoId: cuenta.postoId, repetido: true };

    const todos = tx.select({ id: pedidos.id, estado: pedidos.estado }).from(pedidos).where(eq(pedidos.cuentaId, cuentaId)).all();
    if (pedidoId !== undefined && todos.find((p) => p.id === pedidoId)?.estado === 'cancelado') {
      throw new ErrorNegocio(409, 'cancelado', 'Ese pedido fue cancelado.');
    }
    const otros = todos.filter((p) => p.estado === 'pendiente' && p.id !== pedidoId).map((p) => p.id);
    if (otros.length) {
      throw new ErrorNegocio(409, 'pendientes',
        `No se puede cobrar: el Posto tiene otros tickets pendientes (${otros.map((o) => `#${o}`).join(', ')}).`, { pedidos: otros });
    }
    // Sin caja abierta no se cobra: todo cobro queda dentro de un turno.
    const turnoId = turnoParaUsar(tx);
    const total = totalCuenta(tx, cuentaId);
    if (total !== totalEsperado) {
      throw new ErrorNegocio(409, 'total_cambio', 'La cuenta cambió. Revisá el nuevo total antes de cobrar.', { total });
    }
    const pagado = formas.reduce((s, p) => s + p.monto, 0);
    if (pagado !== total) {
      throw new ErrorNegocio(400, 'pago_incompleto', pagado < total
        ? 'Las formas de pago no cubren el total de la cuenta.' : 'Las formas de pago suman más que el total de la cuenta.', { total, pagado });
    }
    const ahora = new Date();
    if (pedidoId !== undefined) {
      tx.update(pedidos).set({ estado: 'atendido', atendidoEn: ahora, atendidoPor: mozoId })
        .where(and(eq(pedidos.id, pedidoId), eq(pedidos.estado, 'pendiente'))).run();
    }
    tx.update(cuentas).set({ cerradaEn: ahora, cobradaPor: mozoId }).where(eq(cuentas.id, cuentaId)).run();
    recalcularCuenta(tx, cuentaId);
    // Hasta 10 formas de pago: entran en una sola consulta.
    if (formas.length) {
      tx.insert(pagos).values(formas.map((p) => ({
        cuentaId, turnoId, forma: p.forma, montoCentavos: p.monto, recibidoCentavos: p.forma === 'efectivo' ? (p.recibido ?? null) : null, usuarioId: mozoId,
      }))).run();
    }
    cerrarLlamados(tx, cuenta.postoId, 'cobrado', mozoId);
    tx.delete(sesionesCliente).where(eq(sesionesCliente.postoId, cuenta.postoId)).run();
    return { postoId: cuenta.postoId, repetido: false };
  });
}

/**
 * Mueve la cuenta abierta de un Posto a otro. Si el destino esta libre, la cuenta se muda;
 * si ya tiene cuenta abierta, se unen (los pedidos pasan a la del destino). Los celulares del origen
 * tienen que volver a escanear. Los pedidos pendientes se mudan con la cuenta.
 */
export function moverCuenta(db: Base, origen: number, destino: number, usuarioId: number) {
  if (origen === destino) throw new ErrorNegocio(400, 'mismo_posto', 'Elegí un Posto distinto.');
  return db.transaction((tx) => {
    const ps = tx.select().from(postos).where(inArray(postos.numero, [origen, destino])).all();
    const de = ps.find((p) => p.numero === origen);
    const a = ps.find((p) => p.numero === destino);
    if (!de || !a) throw new ErrorNegocio(404, 'no_existe', 'Ese Posto no existe.');
    if (!a.activo) throw new ErrorNegocio(409, 'posto_inactivo', 'El Posto destino está desactivado.');
    const abierta = (postoId: number) => tx.select({ id: cuentas.id }).from(cuentas)
      .where(and(eq(cuentas.postoId, postoId), isNull(cuentas.cerradaEn))).get()?.id;
    const cuentaDe = abierta(de.id);
    if (!cuentaDe) throw new ErrorNegocio(409, 'sin_cuenta', 'Ese Posto no tiene cuenta abierta.');
    const cuentaA = abierta(a.id);
    if (cuentaA) {
      tx.update(pedidos).set({ cuentaId: cuentaA }).where(eq(pedidos.cuentaId, cuentaDe)).run();
      tx.delete(cuentas).where(eq(cuentas.id, cuentaDe)).run();
      recalcularCuenta(tx, cuentaA);
    } else {
      tx.update(cuentas).set({ postoId: a.id }).where(eq(cuentas.id, cuentaDe)).run();
    }
    // Los celulares del origen quedan afuera: sus llamados se cierran (desde la mesa nueva se llama de nuevo).
    cerrarLlamados(tx, de.id, 'movido', usuarioId);
    tx.delete(sesionesCliente).where(eq(sesionesCliente.postoId, de.id)).run();
    return { unida: !!cuentaA, origenId: de.id, destinoId: a.id };
  });
}
