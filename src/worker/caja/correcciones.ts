import { and, desc, eq, isNull, max, sql, sum } from 'drizzle-orm';
import type { Base, BaseOTx, Tx } from '../db/conexion.ts';
import { correccionesCobro, cuentas, pagos, postos, turnosCaja, usuarios } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import { controlarPagos, insertarPagos, type Pago } from '../cuentas/pagos.ts';
import { pedidosDeCuenta } from '../pedidos/pedidos.ts';
import { turnoParaUsar } from './caja.ts';

/** Cuentas cobradas en el turno abierto, la ultima primero. Sin la forma de pago: el cierre de caja es "ciego". */
export function cobrosDelTurno(db: Base, cajaId?: number) {
  const turnoId = turnoParaUsar(db, cajaId);
  return db.select({
    id: cuentas.id, posto: postos.numero, cobradaEn: cuentas.cerradaEn, por: usuarios.nombre, total: sum(pagos.montoCentavos).mapWith(Number),
  }).from(pagos).innerJoin(cuentas, eq(cuentas.id, pagos.cuentaId)).innerJoin(postos, eq(postos.id, cuentas.postoId))
    .leftJoin(usuarios, eq(usuarios.id, cuentas.cobradaPor))
    .where(eq(pagos.turnoId, turnoId)).groupBy(cuentas.id).orderBy(desc(max(pagos.id))).all();
}

/** La cuenta y sus pagos, solo si el turno en que se cobro sigue abierto (en cualquier caja): los cierres ya hechos no cambian. */
function buscarCobro(db: BaseOTx, cuentaId: number) {
  const cuenta = db.select().from(cuentas).where(eq(cuentas.id, cuentaId)).get();
  if (!cuenta) throw new ErrorNegocio(404, 'no_existe', 'Esa cuenta no existe.');
  if (!cuenta.cerradaEn) throw new ErrorNegocio(409, 'no_cobrada', 'Esa cuenta ya está abierta: no hay cobro para corregir.');
  const filas = db.select().from(pagos).where(eq(pagos.cuentaId, cuentaId)).orderBy(pagos.id).all();
  const turnoId = filas[0]?.turnoId;
  if (!turnoId || !db.select({ id: turnosCaja.id }).from(turnosCaja).where(and(eq(turnosCaja.id, turnoId), isNull(turnosCaja.cerradoEn))).get()) {
    throw new ErrorNegocio(409, 'otro_turno', 'La caja de ese cobro ya se cerró: no se puede corregir.');
  }
  return { turnoId, cuenta, filas };
}

export function detalleCobro(db: Base, cuentaId: number) {
  const { cuenta, filas } = buscarCobro(db, cuentaId);
  return {
    id: cuenta.id, total: filas.reduce((s, p) => s + p.montoCentavos, 0),
    pagos: filas.map((p) => ({ forma: p.forma, monto: p.montoCentavos, recibido: p.recibidoCentavos })),
    pedidos: pedidosDeCuenta(db, cuentaId),
  };
}

const resumen = (formas: Pago[]) => formas.map(({ forma, monto }) => ({ forma, monto }));
const deFilas = (filas: (typeof pagos.$inferSelect)[]) => filas.map((p) => ({ forma: p.forma, monto: p.montoCentavos }));

/** Cambia como se pago. El total, quien cobro, la hora y el turno quedan como estaban. */
export function cambiarForma(db: Base, cuentaId: number, usuarioId: number, formas: Pago[], motivo: string) {
  db.transaction((tx: Tx) => {
    const { turnoId, filas } = buscarCobro(tx, cuentaId);
    controlarPagos(filas.reduce((s, p) => s + p.montoCentavos, 0), formas);
    tx.delete(pagos).where(eq(pagos.cuentaId, cuentaId)).run();
    insertarPagos(tx, { cuentaId, turnoId, usuarioId: filas[0]!.usuarioId, creadoEn: filas[0]!.creadoEn }, formas);
    tx.insert(correccionesCobro).values({
      cuentaId, turnoId, tipo: 'forma', antes: deFilas(filas), despues: resumen(formas), motivo, usuarioId,
    }).run();
  });
}

/** Deshace el cobro: la cuenta vuelve a quedar abierta en su Posto, con los pedidos ya entregados. */
export function reabrirCuenta(db: Base, cuentaId: number, usuarioId: number, motivo: string) {
  db.transaction((tx: Tx) => {
    const { turnoId, cuenta, filas } = buscarCobro(tx, cuentaId);
    const ocupada = tx.get(sql`select 1 from cuentas where posto_id = ${cuenta.postoId} and cerrada_en is null`);
    if (ocupada) {
      throw new ErrorNegocio(409, 'posto_ocupado',
        'Ese Posto ya tiene otra cuenta abierta. Primero hay que cobrarla o moverla a otro Posto, y después reabrir esta.');
    }
    tx.delete(pagos).where(eq(pagos.cuentaId, cuentaId)).run();
    tx.update(cuentas).set({ cerradaEn: null, cobradaPor: null }).where(eq(cuentas.id, cuentaId)).run();
    tx.insert(correccionesCobro).values({ cuentaId, turnoId, tipo: 'reabrir', antes: deFilas(filas), despues: [], motivo, usuarioId }).run();
  });
}
