import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Base, BaseOTx, Tx } from '../db/conexion.ts';
import { correccionesCobro, cuentas, pagos, postos, retirosCaja, turnosCaja, usuarios } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';

export const errorCajaCerrada = () =>
  new ErrorNegocio(409, 'caja_cerrada', 'La caja está cerrada: pedile al cajero que la abra para poder cobrar.');

/** El turno abierto (dentro de la misma transaccion que lo usa: no se puede cerrar en el medio). */
export function turnoParaUsar(tx: BaseOTx) {
  const t = tx.select({ id: turnosCaja.id }).from(turnosCaja).where(isNull(turnosCaja.cerradoEn)).get();
  if (!t) throw errorCajaCerrada();
  return t.id;
}

/** Totales de un turno. El efectivo esperado es fondo + cobrado en efectivo - retiros. */
function totales(db: BaseOTx, turnoId: number, fondo: number) {
  const porForma = db.select({
    forma: pagos.forma, cuentas: sql<number>`count(distinct ${pagos.cuentaId})`, monto: sql<number>`sum(${pagos.montoCentavos})`,
  }).from(pagos).where(eq(pagos.turnoId, turnoId)).groupBy(pagos.forma).all().map((f) => ({ ...f, cuentas: Number(f.cuentas), monto: Number(f.monto) }));
  const retiros = db.select({
    id: retirosCaja.id, monto: retirosCaja.montoCentavos, motivo: retirosCaja.motivo, creadoEn: retirosCaja.creadoEn, por: usuarios.nombre,
  }).from(retirosCaja).innerJoin(usuarios, eq(usuarios.id, retirosCaja.usuarioId)).where(eq(retirosCaja.turnoId, turnoId)).orderBy(retirosCaja.id).all();
  const correcciones = db.select({
    id: correccionesCobro.id, tipo: correccionesCobro.tipo, posto: postos.numero, antes: correccionesCobro.antes, despues: correccionesCobro.despues,
    motivo: correccionesCobro.motivo, creadoEn: correccionesCobro.creadoEn, por: usuarios.nombre,
  }).from(correccionesCobro).innerJoin(cuentas, eq(cuentas.id, correccionesCobro.cuentaId)).innerJoin(postos, eq(postos.id, cuentas.postoId))
    .innerJoin(usuarios, eq(usuarios.id, correccionesCobro.usuarioId)).where(eq(correccionesCobro.turnoId, turnoId)).orderBy(correccionesCobro.id).all();
  const efectivo = porForma.find((f) => f.forma === 'efectivo')?.monto ?? 0;
  const totalRetiros = retiros.reduce((s, r) => s + r.monto, 0);
  return { porForma, retiros, correcciones, efectivo, totalRetiros, esperado: fondo + efectivo - totalRetiros };
}

/**
 * Estado de la caja. Con el turno abierto NO se informa el efectivo (cobrado ni esperado):
 * el cierre es "ciego", el cajero cuenta primero y despues ve la diferencia.
 */
export function estadoCaja(db: Base) {
  const t = db.select({
    id: turnosCaja.id, abiertoEn: turnosCaja.abiertoEn, fondo: turnosCaja.fondoCentavos, abiertoPor: usuarios.nombre,
  }).from(turnosCaja).innerJoin(usuarios, eq(usuarios.id, turnosCaja.abiertoPor)).where(isNull(turnosCaja.cerradoEn)).get();
  if (!t) return { abierto: null };
  const x = totales(db, t.id, t.fondo);
  const cobradas = db.select({ n: sql<number>`count(distinct ${pagos.cuentaId})` }).from(pagos).where(eq(pagos.turnoId, t.id)).get();
  return {
    abierto: {
      ...t, retiros: x.retiros, correcciones: x.correcciones, totalRetiros: x.totalRetiros,
      otrasFormas: x.porForma.filter((f) => f.forma !== 'efectivo'),
      cuentas: Number(cobradas?.n ?? 0),
    },
  };
}

export function abrirCaja(db: Base, usuarioId: number, fondo: number) {
  // El indice unico "una_caja_abierta" tambien lo impide; asi el mensaje es claro.
  if (db.select({ id: turnosCaja.id }).from(turnosCaja).where(isNull(turnosCaja.cerradoEn)).get()) {
    throw new ErrorNegocio(409, 'caja_abierta', 'La caja ya está abierta.');
  }
  return db.insert(turnosCaja).values({ abiertoPor: usuarioId, fondoCentavos: fondo }).returning({ id: turnosCaja.id }).get().id;
}

export function retirar(db: Base, usuarioId: number, monto: number, motivo: string) {
  db.transaction((tx) => {
    const turnoId = turnoParaUsar(tx);
    tx.insert(retirosCaja).values({ turnoId, montoCentavos: monto, motivo, usuarioId }).run();
  });
}

/** Cierra el turno con lo contado. */
export function cerrarCaja(db: Base, usuarioId: number, contado: number, nota: string) {
  return db.transaction((tx: Tx) => {
    const t = tx.select().from(turnosCaja).where(isNull(turnosCaja.cerradoEn)).get();
    if (!t) throw new ErrorNegocio(409, 'caja_cerrada', 'La caja ya está cerrada.');
    const x = totales(tx, t.id, t.fondoCentavos);
    tx.update(turnosCaja).set({
      cerradoEn: new Date(), cerradoPor: usuarioId, esperadoCentavos: x.esperado, contadoCentavos: contado, notaCierre: nota,
    }).where(eq(turnosCaja.id, t.id)).run();
    return t.id;
  });
}

/** Detalle de un turno cerrado (o de los ultimos), con su arqueo. */
export function turnosCerrados(db: Base, opciones: { id?: number; limite?: number } = {}) {
  const abrio = sql<string>`(select nombre from usuarios where id = ${turnosCaja.abiertoPor})`;
  const cerro = sql<string>`(select nombre from usuarios where id = ${turnosCaja.cerradoPor})`;
  const filas = db.select({
    id: turnosCaja.id, abiertoEn: turnosCaja.abiertoEn, cerradoEn: turnosCaja.cerradoEn, abiertoPor: abrio, cerradoPor: cerro,
    fondo: turnosCaja.fondoCentavos, esperado: turnosCaja.esperadoCentavos, contado: turnosCaja.contadoCentavos, nota: turnosCaja.notaCierre,
  }).from(turnosCaja).where(and(isNotNull(turnosCaja.cerradoEn), opciones.id ? eq(turnosCaja.id, opciones.id) : undefined))
    .orderBy(desc(turnosCaja.id)).limit(opciones.limite ?? 20).all();
  return filas.map((f) => {
    const x = totales(db, f.id, f.fondo);
    return {
      ...f, esperado: f.esperado!, contado: f.contado!, diferencia: f.contado! - f.esperado!,
      efectivoCobrado: x.efectivo, totalRetiros: x.totalRetiros, porForma: x.porForma, retiros: x.retiros, correcciones: x.correcciones,
      totalCobrado: x.porForma.reduce((s, p) => s + p.monto, 0),
    };
  });
}
