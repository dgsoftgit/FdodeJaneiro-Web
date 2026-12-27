import { escrituras, MAX_ESCRITURAS, SISTEMA, type Fila, type Respaldo } from '../../compartido/respaldo.ts';
import type { Base } from '../db/conexion.ts';
import { configuracion } from '../db/schema.ts';
import { sembrar } from '../db/seed.ts';
import { ErrorNegocio, errorDeBase } from '../errores.ts';
import { TABLAS_RESPALDO } from './rutas.ts';

/** No van en el respaldo, pero apuntan a usuarios, cajas o Postos que se reemplazan. */
const PASAJERAS = ['impresiones', 'sesiones', 'sesiones_cliente', 'intentos'];
const LETRAS_POR_LOTE = 500_000;

const sqlDe = (db: Base) => (db as unknown as { $client: DurableObjectStorage }).$client.sql;

/** Cuanto cuesta cargar una fila de cada tabla, y cuantas hay que borrar antes. */
export function costoRestaurar(db: Base) {
  const sql = sqlDe(db);
  const indices = new Map(sql.exec<{ t: string; n: number }>("select tbl_name as t, count(*) as n from sqlite_master where type = 'index' group by tbl_name")
    .toArray().map((f) => [f.t, f.n]));
  return {
    pesos: Object.fromEntries(TABLAS_RESPALDO.map((t) => [t, 1 + (indices.get(t) ?? 0)])) as Record<string, number>,
    borrar: [...TABLAS_RESPALDO, ...PASAJERAS].reduce((s, t) => s + sql.exec<{ n: number }>(`select count(*) as n from ${t}`).one().n, 0),
  };
}

const malo = (mensaje: string) => new ErrorNegocio(400, 'respaldo_invalido', mensaje);

function controlar(x: unknown): Respaldo {
  const r = x as Respaldo | null;
  const esTabla = (filas: unknown) => Array.isArray(filas) && filas.every((f) => f && typeof f === 'object'
    && Object.values(f).every((v) => v === null || typeof v === 'string' || typeof v === 'number'));
  if (r?.sistema !== SISTEMA || !r.tablas || typeof r.tablas !== 'object' || Number.isNaN(Date.parse(r.creado))) throw malo('Ese archivo no es un respaldo de este sistema.');
  if (!Object.values(r.tablas).every(esTabla)) throw malo('El archivo del respaldo está dañado.');
  if (Object.keys(r.tablas).some((t) => !(TABLAS_RESPALDO as readonly string[]).includes(t))) throw malo('El respaldo es de una versión más nueva del sistema.');
  if (!r.tablas.usuarios?.some((u) => u.rol === 'admin' && u.activo === 1)) throw malo('El respaldo no tiene ningún encargado activo: nadie podría entrar.');
  if (!r.tablas.productos || !r.tablas.postos || !r.tablas.configuracion?.length) throw malo('Al respaldo le faltan datos.');
  return r;
}

function* lotes(filas: Fila[]) {
  let lote: string[] = [];
  let largo = 0;
  for (const f of filas) {
    const j = JSON.stringify(f);
    if (largo + j.length > LETRAS_POR_LOTE && lote.length) { yield `[${lote.join()}]`; lote = []; largo = 0; }
    lote.push(j);
    largo += j.length;
  }
  if (lote.length) yield `[${lote.join()}]`;
}

/**
 * Reemplaza todos los datos por los del respaldo: queda entero o no cambia nada.
 * Un respaldo de una version anterior sirve: lo que no tenia queda con su valor por defecto.
 */
export function restaurar(db: Base, datos: unknown) {
  const { tablas, creado } = controlar(datos);
  const sql = sqlDe(db);
  const { pesos, borrar } = costoRestaurar(db);
  const total = borrar + escrituras(tablas, pesos);
  if (total > MAX_ESCRITURAS) {
    throw new ErrorNegocio(409, 'respaldo_grande', 'Ese respaldo no entra en lo que el plan gratis deja escribir en un día. Elegí cargar menos historial.', { total });
  }
  try {
    db.transaction((tx) => {
      // Las que apuntan a otras se borran primero y se cargan ultimas.
      for (const t of [...PASAJERAS, ...[...TABLAS_RESPALDO].reverse()]) sql.exec(`delete from ${t}`);
      for (const t of TABLAS_RESPALDO) {
        const filas = tablas[t];
        if (!filas?.length) continue;
        // Los nombres de columna solo se usan si existen en la base: nada del archivo llega al SQL.
        const reales = new Set(sql.exec(`select * from ${t} limit 0`).columnNames);
        const columnas = [...new Set(filas.flatMap((f) => Object.keys(f)))];
        if (columnas.some((c) => !reales.has(c))) throw malo('El respaldo es de una versión más nueva del sistema.');
        const valores = columnas.map((c) => `json_extract(value, '$.${c}')`);
        for (const l of lotes(filas)) sql.exec(`insert into ${t} (${columnas.join()}) select ${valores.join()} from json_each(?)`, l);
      }
      tx.update(configuracion).set({ ultimoRespaldo: new Date(creado) }).run();
    });
  } catch (e) {
    if (e instanceof ErrorNegocio) throw e;
    if (errorDeBase(e) || /NOT NULL|datatype/.test(String(e))) throw malo('El archivo del respaldo está dañado: hay datos que no coinciden entre sí. No se cambió nada.');
    throw e;
  }
  // Postos o cajas que el respaldo todavia no tenia.
  sembrar(db);
}
