import { and, eq, ne, sql } from 'drizzle-orm';
import type { BaseOTx } from '../db/conexion.ts';
import { cuentas, pedidoItems, pedidos } from '../db/schema.ts';

// SQLite usa enteros de 64 bits: precio x cantidad no desborda.
export const importe = sql`${pedidoItems.precioCentavos} * (${pedidoItems.cantidad} - ${pedidoItems.anuladas})`;

/** Total real de una cuenta, sumando sus pedidos (sin cancelados ni unidades anuladas). */
export function totalCuenta(db: BaseOTx, cuentaId: number) {
  const f = db.select({ t: sql<number>`coalesce(sum(${importe}), 0)` })
    .from(pedidos).innerJoin(pedidoItems, eq(pedidoItems.pedidoId, pedidos.id))
    .where(and(eq(pedidos.cuentaId, cuentaId), ne(pedidos.estado, 'cancelado'))).get();
  return Number(f!.t);
}

/**
 * Vuelve a calcular el resumen guardado de la cuenta (total y tickets pendientes).
 * Se llama despues de todo cambio en sus pedidos: crear, atender, anular, cancelar, unir, cobrar.
 * Solo lee los pedidos de esa cuenta.
 */
export function recalcularCuenta(db: BaseOTx, cuentaId: number) {
  const p = db.select({ n: sql<number>`count(*)` }).from(pedidos)
    .where(and(eq(pedidos.cuentaId, cuentaId), eq(pedidos.estado, 'pendiente'))).get();
  db.update(cuentas).set({ totalCentavos: totalCuenta(db, cuentaId), pendientes: Number(p!.n) }).where(eq(cuentas.id, cuentaId)).run();
}
