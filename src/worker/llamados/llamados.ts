import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Base, BaseOTx } from '../db/conexion.ts';
import { cuentas, llamados, postos } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';

export type TipoLlamado = 'mozo' | 'cuenta';
export type Forma = 'efectivo' | 'debito' | 'credito' | 'transferencia' | 'qr';

const abiertos = (postoId: number) => and(eq(llamados.postoId, postoId), isNull(llamados.cerradoEn));

/**
 * El cliente llama al mozo o pide la cuenta. Apretar de nuevo no crea otro llamado ni le cambia la hora
 * (no pierde el lugar en la fila); al pedir la cuenta otra vez solo se actualiza la forma de pago.
 * Devuelve `nuevo` para avisar al personal solo cuando hace falta.
 */
export function llamar(db: Base, postoId: number, tipo: TipoLlamado, formaPago: Forma | null) {
  return db.transaction((tx) => {
    if (tipo === 'cuenta') {
      const c = tx.select({ id: cuentas.id }).from(cuentas).where(and(eq(cuentas.postoId, postoId), isNull(cuentas.cerradaEn))).get();
      if (!c) throw new ErrorNegocio(409, 'sin_cuenta', 'Todavía no hay nada para cobrar en este Posto.');
    }
    const ya = tx.select().from(llamados).where(and(abiertos(postoId), eq(llamados.tipo, tipo))).get();
    if (ya) {
      if (tipo === 'cuenta' && ya.formaPago !== formaPago) {
        tx.update(llamados).set({ formaPago }).where(eq(llamados.id, ya.id)).run();
        return { nuevo: false, cambio: true };
      }
      return { nuevo: false, cambio: false };
    }
    tx.insert(llamados).values({ postoId, tipo, formaPago: tipo === 'cuenta' ? formaPago : null }).run();
    return { nuevo: true, cambio: true };
  });
}

/** El cliente se arrepiente: devuelve false si ya no habia nada abierto. */
export function cancelarLlamado(db: Base, postoId: number, tipo: TipoLlamado) {
  return db.update(llamados).set({ cerradoEn: new Date(), cierre: 'cancelado' })
    .where(and(abiertos(postoId), eq(llamados.tipo, tipo))).returning({ id: llamados.id }).all().length > 0;
}

/** El mozo fue a la mesa. Devuelve el Posto para avisar a sus celulares, o null si ya estaba cerrado. */
export function atenderLlamado(db: Base, id: number, usuarioId: number) {
  const r = db.update(llamados).set({ cerradoEn: new Date(), cierre: 'atendido', cerradoPor: usuarioId })
    .where(and(eq(llamados.id, id), isNull(llamados.cerradoEn))).returning({ postoId: llamados.postoId }).get();
  if (r) return r.postoId;
  if (!db.select({ id: llamados.id }).from(llamados).where(eq(llamados.id, id)).get()) {
    throw new ErrorNegocio(404, 'no_existe', 'Ese llamado no existe.');
  }
  return null;
}

/** Dentro del cobro o del cambio de mesa: los llamados abiertos de ese Posto ya no tienen sentido. */
export function cerrarLlamados(tx: BaseOTx, postoId: number, cierre: 'cobrado' | 'movido', usuarioId: number | null) {
  tx.update(llamados).set({ cerradoEn: new Date(), cierre, cerradoPor: usuarioId }).where(abiertos(postoId)).run();
}

export function llamadosDelPosto(db: Base, postoId: number) {
  return db.select({ id: llamados.id, tipo: llamados.tipo, formaPago: llamados.formaPago, creadoEn: llamados.creadoEn })
    .from(llamados).where(abiertos(postoId)).orderBy(asc(llamados.creadoEn)).all();
}

/** Para el mozo: todos los abiertos, el mas viejo primero. */
export function llamadosAbiertos(db: Base) {
  // Por el indice de abiertos: sin el, SQLite puede recorrer todos los llamados de la historia en orden de fecha.
  type Fila = { id: number; posto: number; tipo: 'mozo' | 'cuenta'; formaPago: string | null; creadoEn: number };
  return db.all<Fila>(sql`select llamados.id, postos.numero as posto, llamados.tipo, llamados.forma_pago as formaPago, llamados.creado_en as creadoEn
    from llamados indexed by un_llamado_abierto join postos on postos.id = llamados.posto_id where llamados.cerrado_en is null`)
    .sort((x, y) => x.creadoEn - y.creadoEn || x.id - y.id).map((f) => ({ ...f, creadoEn: new Date(f.creadoEn) }));
}
