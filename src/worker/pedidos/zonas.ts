import { and, eq, gt, lt } from 'drizzle-orm';
import type { Base, BaseOTx } from '../db/conexion.ts';
import { mozoPostos, postos } from '../db/schema.ts';
import { PRIMER_MOSTRADOR } from '../db/seed.ts';

/** Cada 12 horas lo aprendido vale la mitad: si al mozo le cambian la zona, lo de esta noche pasa adelante enseguida. */
const MITAD_MS = 12 * 3600_000;
const OLVIDO_MS = 30 * 24 * 3600_000;
export const MAX_MIS_POSTOS = 12;

const valorA = (puntos: number, desde: Date, ahora: number) => puntos * 0.5 ** (Math.max(0, ahora - desde.getTime()) / MITAD_MS);

/** El mozo cargo, entrego o cobro algo en ese Posto: suma un punto. Dentro de la misma transaccion de esa accion. */
export function aprender(tx: BaseOTx, usuarioId: number, postoId: number, ahora = new Date()) {
  const previo = tx.select().from(mozoPostos).where(and(eq(mozoPostos.usuarioId, usuarioId), eq(mozoPostos.postoId, postoId))).get();
  const puntos = 1 + (previo ? valorA(previo.puntos, previo.ultimo, ahora.getTime()) : 0);
  tx.insert(mozoPostos).values({ usuarioId, postoId, puntos, ultimo: ahora })
    .onConflictDoUpdate({ target: [mozoPostos.usuarioId, mozoPostos.postoId], set: { puntos, ultimo: ahora } }).run();
}

/**
 * Las mesas que mas atiende el mozo (sin mostradores ni desactivadas). Se eligen por puntos pero se devuelven
 * por numero: asi los botones no cambian de lugar justo cuando el mozo los va a tocar.
 */
export function misPostos(db: Base, usuarioId: number, ahora = Date.now()) {
  return db.select({ numero: postos.numero, puntos: mozoPostos.puntos, ultimo: mozoPostos.ultimo })
    .from(mozoPostos).innerJoin(postos, eq(postos.id, mozoPostos.postoId))
    .where(and(eq(mozoPostos.usuarioId, usuarioId), gt(mozoPostos.ultimo, new Date(ahora - OLVIDO_MS)),
      eq(postos.activo, true), lt(postos.numero, PRIMER_MOSTRADOR))).all()
    .map((p) => ({ numero: p.numero, valor: valorA(p.puntos, p.ultimo, ahora) }))
    .sort((x, y) => y.valor - x.valor || x.numero - y.numero).slice(0, MAX_MIS_POSTOS)
    .map((p) => p.numero).sort((x, y) => x - y);
}
