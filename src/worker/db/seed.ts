import { lte } from 'drizzle-orm';
import { hashClave, nuevoToken } from '../auth/claves.ts';
import type { Base, BaseOTx } from './conexion.ts';
import { enLotes, filasPorLote } from './lotes.ts';
import { MAX_CAJAS_CON_POSTO, postoDeCaja, PRIMER_MOSTRADOR } from '../../compartido/postos.ts';
import { cajas, configuracion, datosFiscales, postos, usuarios } from './schema.ts';

/** Mesas: Postos 1 a 200. Al cambiarlo, cambiar tambien `MESAS` en web/src/compartido/api.ts. */
export const MESAS = 200;
/** 501 a 505: mostrador (ventas en la barra, sin mesa). 506 a 508: especiales; sus nombres estan en src/compartido/postos.ts. */
export { PRIMER_MOSTRADOR };
export const NUMEROS_POSTOS = [...Array.from({ length: MESAS }, (_, i) => i + 1), ...Array.from({ length: 8 }, (_, i) => PRIMER_MOSTRADOR + i)];

/** El Posto propio de una caja, para vender directo ahi. No hace nada si ya existe. */
export function crearPostoDeCaja(db: BaseOTx, cajaId: number) {
  if (cajaId > MAX_CAJAS_CON_POSTO) return;
  db.insert(postos).values({ numero: postoDeCaja(cajaId), token: nuevoToken() }).onConflictDoNothing({ target: postos.numero }).run();
}

/**
 * Lo minimo para arrancar. Se puede repetir: solo agrega lo que falta y no cambia lo existente.
 * La carta no se siembra: se importa del sistema local (Admin) o se carga a mano.
 */
export function sembrar(db: Base) {
  db.transaction((tx) => {
    tx.insert(configuracion).values({ id: 1 }).onConflictDoNothing().run();
    tx.insert(datosFiscales).values({ id: 1 }).onConflictDoNothing().run();
    tx.insert(cajas).values([{ id: 1, nombre: 'Caja 1' }, { id: 2, nombre: 'Caja 2' }]).onConflictDoNothing().run();
    for (const lote of enLotes(NUMEROS_POSTOS, filasPorLote(4))) {
      tx.insert(postos).values(lote.map((numero) => ({ numero, token: nuevoToken() }))).onConflictDoNothing({ target: postos.numero }).run();
    }
    for (const c of tx.select({ id: cajas.id }).from(cajas).where(lte(cajas.id, MAX_CAJAS_CON_POSTO)).all()) crearPostoDeCaja(tx, c.id);
  });
}

/** Crea el usuario admin si todavia no hay ningun usuario. Devuelve true si lo creo. */
export async function crearAdminInicial(db: Base, clave: string | undefined) {
  if (!clave || db.select({ id: usuarios.id }).from(usuarios).limit(1).get()) return false;
  const claveHash = await hashClave(clave);
  // Se vuelve a mirar: mientras se calculaba la clave pudo haber entrado otro pedido.
  if (db.select({ id: usuarios.id }).from(usuarios).limit(1).get()) return false;
  db.insert(usuarios).values({ usuario: 'admin', nombre: 'Administrador', rol: 'admin', claveHash }).run();
  return true;
}
