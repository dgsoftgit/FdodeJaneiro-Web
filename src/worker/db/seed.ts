import { hashClave, nuevoToken } from '../auth/claves.ts';
import type { Base } from './conexion.ts';
import { enLotes, filasPorLote } from './lotes.ts';
import { configuracion, datosFiscales, postos, usuarios } from './schema.ts';

/** 1 a 500: mesas. 501 a 505: mostrador. */
export const NUMEROS_POSTOS = [...Array.from({ length: 500 }, (_, i) => i + 1), 501, 502, 503, 504, 505];

/**
 * Lo minimo para arrancar. Se puede repetir: solo agrega lo que falta y no cambia los QR existentes.
 * La carta no se siembra: se importa del sistema local (Admin) o se carga a mano.
 */
export function sembrar(db: Base) {
  db.transaction((tx) => {
    tx.insert(configuracion).values({ id: 1 }).onConflictDoNothing().run();
    tx.insert(datosFiscales).values({ id: 1 }).onConflictDoNothing().run();
    for (const lote of enLotes(NUMEROS_POSTOS, filasPorLote(4))) {
      tx.insert(postos).values(lote.map((numero) => ({ numero, token: nuevoToken() }))).onConflictDoNothing({ target: postos.numero }).run();
    }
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
