import { eq, lt } from 'drizzle-orm';
import type { Base } from '../db/conexion.ts';
import { intentos } from '../db/schema.ts';

/** Cuenta intentos por clave dentro de una ventana de tiempo. Se guarda en la base: no se pierde si el objeto se duerme. */
export class Limite {
  private db: Base;
  private prefijo: string;
  private maximo: number;
  private ventanaMs: number;
  constructor(db: Base, prefijo: string, maximo: number, ventanaMs: number) {
    this.db = db;
    this.prefijo = prefijo;
    this.maximo = maximo;
    this.ventanaMs = ventanaMs;
  }

  /** ¿Todavia no se paso del maximo? No registra nada. */
  hayLugar(clave: string) {
    const i = this.db.select().from(intentos).where(eq(intentos.clave, `${this.prefijo}|${clave}`)).get();
    return !i || i.hasta < Date.now() || i.n < this.maximo;
  }

  /** Registra el intento; false si se paso del maximo. */
  permitir(clave: string) {
    const k = `${this.prefijo}|${clave}`;
    const ahora = Date.now();
    const i = this.db.select().from(intentos).where(eq(intentos.clave, k)).get();
    if (!i || i.hasta < ahora) {
      this.db.insert(intentos).values({ clave: k, n: 1, hasta: ahora + this.ventanaMs })
        .onConflictDoUpdate({ target: intentos.clave, set: { n: 1, hasta: ahora + this.ventanaMs } }).run();
      return true;
    }
    this.db.update(intentos).set({ n: i.n + 1 }).where(eq(intentos.clave, k)).run();
    return i.n + 1 <= this.maximo;
  }

  olvidar(clave: string) {
    this.db.delete(intentos).where(eq(intentos.clave, `${this.prefijo}|${clave}`)).run();
  }
}

export function borrarIntentosVencidos(db: Base) {
  db.delete(intentos).where(lt(intentos.hasta, Date.now())).run();
}
